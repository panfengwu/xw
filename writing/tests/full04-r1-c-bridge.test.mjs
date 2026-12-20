/**
 * 全线 04 R1 C 线｜freeze(retain) 的 entry-scene 桥：externalCarry reason 只作内部普通数据，
 * 经主控 continuity-tool 分因后得到安全、精确的 raw message（不泄露原文/演员材料）。
 *
 * 只走真实公开入口：writing_trial_progress remember → writing_trial_chapter start →
 * writing_entry_scene propose/rehearse/respond → writing_trial_chapter freeze(retain)。
 * 合成短句，离线；不改 continuity-tool。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FIRST,
  refOf,
  scriptReplies,
} from './support/full04-c-fixture.mjs';
import {
  C1,
  C2,
  C1_TEXT,
  MD_PATH,
  MD_TEXT,
  ALL_SILENT,
  oralBrief,
} from './support/full04-r1-c-fixture.mjs';
import {
  makeStage,
  rememberOpeningAs,
} from './support/entry-scene-r2-harness.mjs';

/** 续章书：先真实 remember+start，再走 entry 首拍（可选 respond），返回 refs。 */
async function bridgeFlow(t, { markdown, respond = true } = {}) {
  const stage = await makeStage(t);
  const s1 = stage.agent('s1');
  await rememberOpeningAs(stage, s1, '甲的首章：雾还没有散。\n');
  const started = await stage.chapter('start');
  assert.equal(started.ok, true, `续章 start 应成功：${JSON.stringify(started).slice(0, 500)}`);
  stage.actorReply = scriptReplies(FIRST, ALL_SILENT);
  if (markdown !== undefined) {
    await mkdir(join(stage.root, '资料'), { recursive: true });
    await writeFile(join(stage.root, MD_PATH), markdown, 'utf8');
    stage.queueReadConfirm();
  }
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', {
    ...oralBrief(),
    ...(markdown === undefined ? {} : { sourcePath: MD_PATH }),
  });
  assert.equal(proposed.ok, true, `续章 entry propose 应成功：${JSON.stringify(proposed).slice(0, 800)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse');
  assert.equal(first.ok, true, `续章 entry rehearse 应成功：${JSON.stringify(first).slice(0, 800)}`);
  const c1 = refOf(first, C1);
  const c2 = refOf(first, C2);
  if (respond) {
    const second = await stage.entry('respond', { selected: [c1], deliveries: [] });
    assert.equal(second.ok, true, `续章 entry respond 应成功：${JSON.stringify(second).slice(0, 800)}`);
    assert.deepEqual(second.retainable, [c1]);
  }
  return { stage, first, c1, c2 };
}

test('04R1-C11 externalCarry reason 严格分因：缺句 / 多处 / 无权无来源 / 第二拍未完成 / 真过期 经 raw message 区分且不误报重句', async t => {
  // 1) 缺句：carryFor missing → reason=quote_missing → 明确“本稿找不到原句”，不是重句/过期。
  {
    const { stage, c1 } = await bridgeFlow(t);
    const result = await stage.chapter('freeze', {
      chapterTitle: '第二章', text: '第二章正文：这一版没有保留那句原话。\n', retain: [c1],
    });
    assert.equal(result.ok, false, `缺句应拒绝冻结：${JSON.stringify(result).slice(0, 500)}`);
    assert.equal(result.code, 'trial_progress_stale');
    assert.ok(result.message.includes('找不到要保留的原句'), `缺句应明确找不到原句：${result.message}`);
    for (const token of ['多处', '同句或同刻动作在本稿出现多处', '真实过期', '无权或无来源']) {
      assert.equal(result.message.includes(token), false, `缺句不得误报「${token}」：${result.message}`);
    }
    assert.equal(result.message.includes(C1_TEXT), false, '失败 message 不得回显演员原句');
  }

  // 2) 多处：carryFor conflict → reason=quote_multiple → 明确“多处”，并给去掉该编号的恢复路径。
  {
    const { stage, c1 } = await bridgeFlow(t);
    const result = await stage.chapter('freeze', {
      chapterTitle: '第二章',
      text: `第二章。\n先把伞收了。\n中间一句。\n先把伞收了。\n`,
      retain: [c1],
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'trial_progress_conflict');
    assert.ok(result.message.includes('多处'), `多处应明确说多处：${result.message}`);
    assert.equal(result.message.includes('找不到要保留的原句'), false, '多处不得说找不到');
    assert.equal(result.message.includes('真实过期'), false, '多处不得说真实过期');
    assert.equal(result.message.includes('无权或无来源'), false, '多处不得说无权无来源');
  }

  // 3) 无权/不可用 ref（propose 不是可保留外显）：carryFor blocked → reason=ref_unavailable。
  {
    const { stage, c1, c2 } = await bridgeFlow(t);
    assert.notEqual(c1, c2);
    const result = await stage.chapter('freeze', {
      chapterTitle: '第二章', text: `第二章。\n${C1_TEXT}\n`, retain: [c2],
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'trial_progress_stale');
    assert.ok(result.message.includes('无权或无来源'), `不可保留 ref 应说无权/无来源：${result.message}`);
    assert.equal(result.message.includes('多处'), false, '不得把不可保留 ref 说成重句');
    assert.equal(result.message.includes('找不到要保留的原句'), false);
  }

  // 4) 第二拍尚未完成：state.phase != responded → reason=no_source → 无权/无来源（不是重句/过期）。
  {
    const { stage, c1 } = await bridgeFlow(t, { respond: false });
    const result = await stage.chapter('freeze', {
      chapterTitle: '第二章', text: `第二章。\n${C1_TEXT}\n`, retain: [c1],
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'trial_progress_stale');
    assert.ok(result.message.includes('无权或无来源'), `第二拍未完成应说无权/无来源：${result.message}`);
    assert.equal(result.message.includes('多处'), false);
    assert.equal(result.message.includes('真实过期'), false);
  }

  // 5) 真过期：两拍成功后改来源 Markdown → stateLive false → reason=stale（不是缺句/重句/无权）。
  {
    const { stage, c1 } = await bridgeFlow(t, { markdown: MD_TEXT });
    await writeFile(join(stage.root, '资料', '合成.md'), `${MD_TEXT}\n- 完成之后改的资料。\n`, 'utf8');
    const result = await stage.chapter('freeze', {
      chapterTitle: '第二章', text: `第二章。\n${C1_TEXT}\n`, retain: [c1],
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'trial_progress_stale');
    assert.ok(result.message.includes('真实过期'), `来源变化应判真实过期：${result.message}`);
    assert.equal(result.message.includes('多处'), false, '真实过期不得说重句');
    assert.equal(result.message.includes('无权或无来源'), false);
    assert.equal(result.message.includes('找不到要保留的原句'), false);
  }
});
