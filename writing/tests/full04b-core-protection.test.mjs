/**
 * 全线 04B 主控 · 入口保护、边界、重放/跨会话/忘记/变更材料与成本。
 *
 * 只走真实 apply（普通四开关 + entryScene + scenePrep）；不联网、不调真实模型。
 * 旧接口的 4 动作 / 15 顶层参数与 10 动作的边界原样断言，不放松。
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeCoreStage, labelsOf } from './support/full04b-core-fixture.mjs';
import { CH1, DYE_MD, S1_SPACE, dyeWorld } from './support/full04b-core-world-fixture.mjs';

const MD_PATH = '资料/材料.md';

async function withMd(stage, text = DYE_MD) {
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), text, 'utf8');
}

async function anchored(stage) {
  const one = await stage.prep('conceive', { intent: 'discuss', premise: '写个架空的长故事。' });
  assert.equal(one.ok, true, JSON.stringify(one));
  const two = await stage.prep('conceive', {
    intent: 'scene', fixed: ['主角是槐桥本地人，染坊的长女。'], reserved: ['她最后留不留在镇上先别定。'],
    protagonist: { name: '林月禾', basis: 'author' },
  });
  assert.equal(two.ok, true, JSON.stringify(two));
  return two;
}

function queuePrepConfirm(stage) {
  stage.queue('scene-prep-read', () => '允许只读这份资料');
  stage.queue('scene-prep-brief', () => '使用本场备料');
}

function tinyScene(extra = {}) {
  return {
    at: '七月初二·清早', place: '槐桥', day: 108000,
    people: ['林月禾', '冯嫂'],
    life: [
      { holder: '林月禾', at: 107990, kind: 'history', text: '林月禾是槐桥镇林家染坊的长女。', basis: 'proposal' },
    ],
    space: S1_SPACE,
    ...extra,
  };
}

test('入口开关矩阵：scenePrep 缺省关闭、只在普通预设明确接入；缺前置/omitTools/stage 模式都不注册', async t => {
  const off = await makeCoreStage(t, { scenePrep: false });
  assert.equal(off.host.registered.has('writing_scene_prep'), false, '缺省配置不注册新工具');
  const offKeys = [...off.host.registered.keys()].sort();
  assert.equal(offKeys.length, 20, '旧普通配置仍是 20 个工具一字不差');

  const on = await makeCoreStage(t);
  const onKeys = [...on.host.registered.keys()].sort();
  assert.equal(onKeys.length, 21);
  assert.deepEqual(onKeys.filter(key => !offKeys.includes(key)), ['writing_scene_prep'], '只多出唯一一个主笔侧工具');

  for (const [label, override] of [
    ['omitTools 点名', { omitTools: ['writing_adopt', 'writing_scene_prep'] }],
    ['缺 entryScene', { entryScene: false }],
    ['缺 trialChapter', { trialChapter: false }],
    ['缺 trialProgress', { trialProgress: false }],
    ['缺 openingTrial', { openingTrial: false }],
    ['scenePrep 非布尔', { scenePrep: 'true' }],
  ]) {
    const stage = await makeCoreStage(t, override);
    assert.equal(stage.host.registered.has('writing_scene_prep'), false, `${label} 时不注册 writing_scene_prep`);
  }
  const stageMode = await makeCoreStage(t, { stageTrialOnly: true, scenePrep: true });
  assert.equal(stageMode.host.registered.has('writing_scene_prep'), false, '演员试读专用模式不注册构思备料工具');
  assert.equal(stageMode.host.registered.has('writing_entry_scene'), false);
});

test('cordis 普通预设：writing-core 明确 scenePrep:true 并带简短使用指引；旧开关仍在', async () => {
  const text = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  const core = text.slice(text.indexOf('id: writing-core'));
  assert.match(core, /entryScene:\s*true/u);
  assert.match(core, /scenePrep:\s*true/u);
  assert.match(core, /omitTools: \['writing_adopt'\]/u);
  assert.match(text, /writing_scene_prep/u);
  assert.match(text, /保留未定/u);
  assert.match(text, /已定未揭/u);
  assert.match(text, /主角与在场名单分开/u);
  assert.match(text, /无资料照常讨论和独写/u);
  // 新开关不能被非普通预设（演员试读）接走：预设文本中只有一处 scenePrep:true。
  assert.equal([...text.matchAll(/scenePrep:\s*true/gu)].length, 1);
});

test('旧边界不松：writing_entry_scene 仍四动作/十五顶层参数；writing_trial_chapter 仍十动作；旧 propose 仍拒主角不在场', async t => {
  const stage = await makeCoreStage(t);
  const entry = stage.host.registered.get('writing_entry_scene');
  assert.deepEqual(entry.parameters.properties.action.enum, ['propose', 'rehearse', 'respond', 'discard']);
  assert.deepEqual(Object.keys(entry.parameters.properties).sort(), [
    'action', 'at', 'changes', 'cutoff', 'deliveries', 'locked', 'owner', 'people', 'place',
    'projectDir', 'protagonist', 'reach', 'reserved', 'selected', 'sourcePath',
  ]);
  assert.equal(Object.keys(entry.parameters.properties).length, 15);

  const chapter = stage.host.registered.get('writing_trial_chapter');
  assert.deepEqual(chapter.parameters.properties.action.enum, [
    'start', 'freeze', 'read', 'review', 'preview', 'choose', 'from_formal', 'attach', 'rehearse', 'respond',
  ]);

  const prep = stage.host.registered.get('writing_scene_prep');
  assert.deepEqual(prep.parameters.properties.action.enum, ['conceive', 'prepare', 'view', 'forget']);

  // 走旧 propose 的公开调用：主角不在 people 里仍然原样拒绝（旧合约不因新能力放松）。
  const rejected = await stage.entry('propose', {
    owner: '作者', cutoff: '开场前', at: '七月初二·清早', place: '槐桥', protagonist: '林月禾',
    locked: [], reserved: [],
    people: [{ name: '冯嫂', life: [] }, { name: '韩五', life: [] }],
  });
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
  assert.equal(rejected.message, 'protagonist 必须是本场 people 中的一位');
  assert.equal(stage.host.asks.length, 0, '旧提案在问作者前拒绝');
  assert.equal(stage.starts.length, 0);
});

test('新能力边界：最小有效、缺项/未知键/越界/超限；同类空项与最小合法', async t => {
  const stage = await makeCoreStage(t);

  // 最小 valid：conceive 只给 premise。
  const minimal = await stage.prep('conceive', { premise: '写个架空的长故事。' });
  assert.equal(minimal.ok, true, JSON.stringify(minimal));
  assert.equal(minimal.state.intent, 'discuss');

  // 同类空项/清空是合法中性值。
  const neutral = await stage.prep('conceive', {
    fixed: [], tentative: [], direction: null, focus: null, protagonist: null, premise: '写个架空的长故事。',
  });
  assert.equal(neutral.ok, true, JSON.stringify(neutral));

  // 未知键（非空）→ 参数错误，不静默忽略。
  await assert.rejects(() => stage.prep('conceive', { premise: '写个架空的长故事。', bogus: 1 }), /不接受参数 bogus/u);
  // 空模板占位（精确空串/空数组/null）可被容忍，但不改变状态。
  const placeholder = await stage.prep('conceive', { premise: '写个架空的长故事。', scene: null, owner: '', fixed: [] });
  assert.equal(placeholder.ok, true, JSON.stringify(placeholder));

  const before = await stage.prep('view', {});
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.equal(before.state.protagonist, null);

  // prepare 缺项/错型/未知字段/越界 → 都在问作者前拒绝。
  const asksBefore = stage.host.asks.length;
  const noScene = await stage.prep('prepare', {});
  assert.equal(noScene.ok, false);
  assert.equal(noScene.code, 'scene_prep_invalid');
  const noAt = await stage.prep('prepare', { scene: { place: '槐桥', day: 108000, people: ['林月禾'] } });
  assert.equal(noAt.ok, false);
  assert.equal(noAt.code, 'scene_prep_invalid');
  const unknownSceneKey = await stage.prep('prepare', { scene: { ...tinyScene(), extra: 1 } });
  assert.equal(unknownSceneKey.ok, false);
  const nine = await stage.prep('prepare', { scene: tinyScene({ people: ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬'] }) });
  assert.equal(nine.ok, false);
  assert.equal(nine.code, 'scene_prep_invalid');
  const badDay = await stage.prep('prepare', { scene: tinyScene({ day: -1 }) });
  assert.equal(badDay.ok, false);
  const badKind = await stage.prep('prepare', {
    scene: tinyScene({ life: [{ holder: '林月禾', at: 108000, kind: 'dream', text: '梦。', basis: 'fixed' }] }),
  });
  assert.equal(badKind.ok, false);
  const tooLongText = await stage.prep('prepare', {
    scene: tinyScene({ life: [{ holder: '林月禾', at: 108000, kind: 'history', text: '字'.repeat(4001), basis: 'fixed' }] }),
  });
  assert.equal(tooLongText.ok, false);
  const tooMuchLife = await stage.prep('prepare', {
    scene: tinyScene({ life: Array.from({ length: 513 }, () => ({ holder: '林月禾', at: 108000, kind: 'history', text: '一句话。', basis: 'proposal' })) }),
  });
  assert.equal(tooMuchLife.ok, false);
  assert.equal(stage.host.asks.length, asksBefore, '全部坏输入都在任何作者提问前被拒');
  assert.equal(stage.starts.length, 0);

  // 没有主角锚点时 prepare 不擅自代定。
  const stage2 = await makeCoreStage(t);
  const bare = await stage2.prep('conceive', { intent: 'scene', premise: '写个架空的长故事。', delegated: ['别的你看着办'] });
  assert.equal(bare.ok, true, JSON.stringify(bare));
  const noHero = await stage2.prep('prepare', { scene: tinyScene() });
  assert.equal(noHero.ok, false, JSON.stringify(noHero));
  assert.equal(noHero.code, 'scene_prep_invalid');
  // prepare 可以提供 bookProtagonist 作为新会话重建锚点（delegated），但已有作者已定主角时不能借它换人。
  const rebuilt = await stage2.prep('prepare', { scene: tinyScene({ bookProtagonist: '林月禾' }) });
  assert.equal(rebuilt.ok, false, '此处需要先过作者确认；没有队列所以 unavailable，但已进入流程');
  // 上面确认队列未排，走确认后应成功。
  stage2.queue('scene-prep-brief', () => '使用本场备料');
  const rebuiltOk = await stage2.prep('prepare', { scene: tinyScene({ bookProtagonist: '林月禾' }) });
  assert.equal(rebuiltOk.ok, true, JSON.stringify(rebuiltOk));
  assert.equal(rebuiltOk.writer.protagonist, '林月禾');

  // 作者已定主角后，借 bookProtagonist 换人 → conflict（主角可以不在场，但书的主角不变）。
  const stage3 = await makeCoreStage(t);
  await anchored(stage3);
  const swapped = await stage3.prep('prepare', { scene: tinyScene({ bookProtagonist: '林广' }) });
  assert.equal(swapped.ok, false, JSON.stringify(swapped));
  assert.equal(swapped.code, 'scene_prep_conflict');
  assert.equal(stage3.host.asks.length, 0);
});

test('重放/跨会话/忘记/变更材料/切换接点：旧临时材料不复活、不共用授权', async t => {
  const stage = await makeCoreStage(t);
  await withMd(stage);
  // 同调用号同参数重放 → 同一回执（不重复执行）；同调用号换内容 → conflict。
  const replayArgs = { action: 'conceive', intent: 'discuss', premise: '写个架空的长故事。' };
  const a1 = await stage.raw('writing_scene_prep', replayArgs, { callId: 'replay-1' });
  assert.equal(a1.ok, true, JSON.stringify(a1));
  const a2 = await stage.raw('writing_scene_prep', replayArgs, { callId: 'replay-1' });
  assert.deepEqual(a2, a1, '同调用号同参数重放返回同一回执，不重复执行');
  const afterReplay = await stage.prep('view', {});
  assert.equal(afterReplay.state.revision, a1.revision, '重放没有再次推进构思修订');
  const conflictReplay = await stage.raw('writing_scene_prep', { ...replayArgs, premise: '换一个简题。' }, { callId: 'replay-1' });
  assert.equal(conflictReplay.ok, false, JSON.stringify(conflictReplay));
  assert.equal(conflictReplay.code, 'scene_prep_conflict');
  await anchored(stage);

  // 另一个会话（s2）看不到 s1 的会话内构思，也不能借到它的备料/授权。
  const s2view = await stage.raw('writing_scene_prep', { action: 'view' }, { agent: stage.agent('s2'), callId: 's2-view' });
  assert.equal(s2view.ok, true, JSON.stringify(s2view));
  assert.equal(s2view.state, null, '跨会话不共享会话内构思');
  assert.equal(s2view.prepared, null);
  // s2 自己 conceive 成功，也不影响 s1。
  const s2conceive = await stage.raw('writing_scene_prep', {
    action: 'conceive', premise: '另一本书的简题。', intent: 'discuss', protagonist: { name: '另一个人', basis: 'delegated' },
  }, { agent: stage.agent('s2'), callId: 's2-conceive' });
  assert.equal(s2conceive.ok, true, JSON.stringify(s2conceive));
  const s1again = await stage.prep('view', {});
  assert.equal(s1again.state.protagonist, '林月禾', 's2 的构思不改变 s1 的会话内构思');

  // 变更材料：确认后源文件被改 → 原备料失效，rehearse 不启动、不再问演员费。
  queuePrepConfirm(stage);
  const prep = await stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '开场前',
    scene: tinyScene({ world: dyeWorld() }),
  });
  assert.equal(prep.ok, true, JSON.stringify(prep));
  await writeFile(join(stage.root, MD_PATH), `${DYE_MD}\n新添一行，改过材料。\n`, 'utf8');
  const asksBefore = stage.host.asks.length;
  const stale = await stage.entry('rehearse', {});
  assert.equal(stale.ok, false, JSON.stringify(stale));
  assert.equal(stale.code, 'entry_scene_stale');
  assert.equal(stage.starts.length, 0, '旧授权不因材料变更而复活');
  assert.equal(stage.host.asks.length, asksBefore, '材料变了不再追问演员费用');

  // 忘记：清本会话构思与备料，不碰书位（此时无书位）。
  stage.queue('scene-prep-clear', '清除本会话构思');
  const forgot = await stage.prep('forget', {});
  assert.equal(forgot.ok, true, JSON.stringify(forgot));
  const afterForget = await stage.prep('view', {});
  assert.equal(afterForget.state, null);
  assert.equal(afterForget.prepared, null);
  assert.equal(stage.bookRows(), 0, 'forget 不碰书位');
  // 忘记后旧备料不能暗中复活：先前的已确认内容必须重新确认。
  const noOld = await stage.entry('rehearse', {});
  assert.equal(noOld.ok, false);
  assert.equal(stage.starts.length, 0);

  // 切换接点：opening 模式的备料在 remember 建立书位后失效（不复活旧临时材料）。
  const stage2 = await makeCoreStage(t);
  await anchored(stage2);
  stage2.queue('scene-prep-brief', () => '使用本场备料');
  const openingPrep = await stage2.prep('prepare', { scene: tinyScene() });
  assert.equal(openingPrep.ok, true, JSON.stringify(openingPrep));
  assert.equal(openingPrep.mode, 'opening');
  const p = await stage2.opening('prepare', { chapterTitle: '第一章 接据', text: CH1 });
  assert.equal(p.ok, true, JSON.stringify(p));
  const r = { draftId: p.draftId, revision: p.revision };
  assert.equal((await stage2.opening('review', { ...r, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
  assert.equal((await stage2.opening('preview', r)).ok, true);
  stage2.queue('trial-progress-consent', '记住这本书');
  assert.equal((await stage2.progress('remember', {})).ok, true);
  const afterSwitch = await stage2.entry('rehearse', {});
  assert.equal(afterSwitch.ok, false, JSON.stringify(afterSwitch));
  assert.equal(stage2.starts.length, 0, '书位从无到有后，旧 opening 备料不复活、不派演员');
  const view2 = await stage2.prep('view', {});
  assert.equal(view2.prepared, null, '旧备料在 view 里也已被清掉');

  // 同名异书/异目录：另一项目目录的构思与备料互不串。
  const stage3 = await makeCoreStage(t);
  await mkdir(join(stage3.root, '书甲'), { recursive: true });
  await mkdir(join(stage3.root, '书乙'), { recursive: true });
  const inAConceive = await stage3.prep('conceive', {
    projectDir: '书甲', intent: 'scene', fixed: ['主角是槐桥本地人，染坊的长女。'],
    reserved: ['她最后留不留在镇上先别定。'], protagonist: { name: '林月禾', basis: 'author' },
  });
  assert.equal(inAConceive.ok, true, JSON.stringify(inAConceive));
  stage3.queue('scene-prep-brief', () => '使用本场备料');
  const inA = await stage3.prep('prepare', { projectDir: '书甲', scene: tinyScene() });
  assert.equal(inA.ok, true, JSON.stringify(inA));
  const viewB = await stage3.prep('view', { projectDir: '书乙' });
  assert.equal(viewB.ok, true, JSON.stringify(viewB));
  assert.equal(viewB.state, null, '同会话、同名人物，换一个书目录不能借到旧构思');
  assert.equal(viewB.prepared, null, '也不能借到旧备料');
  const viewRoot = await stage3.prep('view', {});
  assert.equal(viewRoot.state, null, '根目录也不共享书甲的构思');
  const viewA = await stage3.prep('view', { projectDir: '书甲' });
  assert.equal(viewA.state.protagonist, '林月禾');
  assert.ok(viewA.prepared !== null, '书甲自己的备料仍在');
});

test('成本：新能力未启用/本场不试演时不多问、不多读、不增演员；启用后不调用试演也零新增模型调用', async t => {
  // 旧路径（未开 scenePrep）照旧：开书 prepare/review/preview 不产生额外提问或模型调用。
  const old = await makeCoreStage(t, { scenePrep: false });
  const p = await old.opening('prepare', { chapterTitle: '第一章 接据', text: CH1 });
  assert.equal(p.ok, true);
  const ref = { draftId: p.draftId, revision: p.revision };
  assert.equal((await old.opening('review', { ...ref, verdict: 'pass', summary: '读完。', findings: [] })).ok, true);
  assert.equal((await old.opening('preview', ref)).ok, true);
  assert.equal(old.host.asks.length, 0);
  assert.equal(old.resolveCalls.length, 0);
  assert.equal(old.starts.length, 0);

  // 新开关开着但只讨论/只备料：不问演员费、不派演员、不调模型、不写盘。
  const stage = await makeCoreStage(t);
  await anchored(stage);
  const view = await stage.prep('view', {});
  assert.equal(view.ok, true);
  assert.equal(stage.host.asks.length, 0, '只记录构思/查看不追问作者');
  stage.queue('scene-prep-brief', () => '使用本场备料');
  const prep = await stage.prep('prepare', { scene: tinyScene() });
  assert.equal(prep.ok, true);
  assert.equal(stage.host.asks.length, 1, '只问了一次本场提案确认；未问演员费');
  assert.deepEqual(stage.asksIds(), ['scene-prep-brief']);
  assert.equal(stage.resolveCalls.length, 0, '没有额外模型调用');
  assert.equal(stage.starts.length, 0, '没有演员启动');
  assert.deepEqual(await stage.files(), {}, '不写盘');
});
