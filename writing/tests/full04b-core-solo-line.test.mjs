/**
 * 全线 04B 主控 · 独写线（无演员、无资料、无登记；只用临时试读进度）。
 *
 * 普通 apply（四开关 + entryScene + scenePrep）注册的真实工具：
 *   writing_scene_prep conceive/prepare → writing_opening_trial prepare/review/preview
 *   → 拒 remember（进度不变）→ 作者确认 remember → writing_trial_chapter start
 *   → 二甲/二乙 freeze/read/review/preview（展示顺序与选中顺序错开）→ choose 取消（接点不动）
 *   → choose 乙 → start → writing_scene_prep.prepare（用乙的后果重算下一场）
 *   → 第三章 freeze/read/review/preview（不再 choose，接点仍是第二章）。
 *
 * 材料全是本文件自造的合成短句；不联网、不调真实模型。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { makeCoreStage, labelsOf, cancelLabel } from './support/full04b-core-fixture.mjs';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const PREMISE = '写个架空的长故事。主角是槐桥本地人，染坊的长女，调色好，买东西爱占点便宜。她最后留不留在镇上先别定，别的你看着办。';
const FIXED = ['主角是槐桥本地人，染坊的长女，调色好，买东西爱占点便宜。', '主角叫林月禾，写她，不要换成她爹。'];
const RESERVED = ['她最后留不留在镇上先别定。'];
const CH1 = '第一章 接据\n\n七月初二清早，林广出门前把月禾叫住：这两日，南架上先晒哪家的布，你排。月禾应下，手里还攥着昨日记的账。\n';
const CH2_A = '第二章 南架让给织户\n\n月禾把南架让给了水巷的织户。下工时，林家还有两捆白布没晾。\n';
const CH2_B = '第二章 白布先晾\n\n月禾先晾了林家的两捆白布。林广当着众人说，往后染坊交给她掌管。\n旁边有人嘀咕，往后南架怕都要听她的。\n';
const CH3 = '第三章 交托之后\n\n林广的话还在耳边。月禾没有先去看南架，只把自家那两捆白布重新数了一遍，又把账本压在灶台的石板下。\n';

const LINE_A = '月禾把南架让给了水巷的织户。下工时，林家还有两捆白布没晾。';
const LINE_B1 = '月禾先晾了林家的两捆白布。';
const LINE_B2 = '林广当着众人说，往后染坊交给她掌管。';
const LINE_B3 = '旁边有人嘀咕，往后南架怕都要听她的。';

test('独写线：简题→定名→改方向→查看本场材料→首章→拒记住→记住→二稿错序选→后果备第三章→不再选仍接第二章', async t => {
  const stage = await makeCoreStage(t);

  // 0. 干净起点：无书位、无资料文件、无演员。
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
  assert.equal(stage.starts.length, 0);

  // 1. 先只有简题：只聊方向不要求工具、真实姓名或填表。
  const talk = await stage.prep('conceive', { intent: 'discuss', premise: PREMISE, tentative: ['甲：先写一缸布的本钱怎么凑。', '乙：先写她的手艺到别人铺子里还算不算数。'] });
  assert.equal(talk.ok, true, JSON.stringify(talk));
  assert.equal(talk.revision, 1);
  assert.equal(talk.writer.protagonist, null, '只聊方向时不抢定主角');
  assert.equal(talk.writer.premise, PREMISE);
  assert.equal(talk.state.intent, 'discuss');

  // 2. 作者定名、其余委托；保留未定不动。
  const anchored = await stage.prep('conceive', {
    intent: 'scene',
    fixed: FIXED,
    delegated: ['别的你看着办'],
    reserved: RESERVED,
    protagonist: { name: '林月禾', basis: 'author' },
  });
  assert.equal(anchored.ok, true, JSON.stringify(anchored));
  assert.equal(anchored.revision, 2);
  assert.equal(anchored.writer.protagonist, '林月禾');
  assert.equal(anchored.writer.protagonistBasis, 'author');
  assert.deepEqual(anchored.writer.fixed, FIXED);
  assert.deepEqual(anchored.writer.reserved, RESERVED);
  assert.equal(anchored.canPrepare, true, '定名后可以开始本场备料');

  // 3. 主笔另换一次全书方向：只改暂想与 direction，不动作者已定身份与保留未定。
  const before = JSON.stringify(anchored.writer.fixed);
  const revised = await stage.prep('conceive', {
    direction: {
      text: '乙：她的手艺到了别人的铺子里，还算不算数。',
      whyNow: '一口蓝缸刚空出来，她手上有活。',
      uncertain: '这条方向能不能走通，还说不准。',
    },
    tentative: ['乙：她的手艺到了别人的铺子里，还算不算数。'],
  });
  assert.equal(revised.ok, true, JSON.stringify(revised));
  assert.equal(revised.revision, 3);
  assert.equal(JSON.stringify(revised.writer.fixed), before, '已定条件不被后一次构思覆盖');
  assert.deepEqual(revised.writer.reserved, RESERVED);
  assert.equal(revised.writer.direction.text, '乙：她的手艺到了别人的铺子里，还算不算数。');
  assert.equal(revised.writer.direction.whyNow, '一口蓝缸刚空出来，她手上有活。');

  // 4. 查看本场相关材料：口头备料，没有 sourcePath → 不问读源、不搜目录、不读文件。
  stage.queue('scene-prep-brief', question => labelsOf(question).find(label => label === '使用本场备料'));
  const prep1 = await stage.prep('prepare', {
    scene: {
      at: '七月初二·清早', place: '槐桥', day: 108000,
      people: ['林月禾', '冯嫂'],
      life: [
        { holder: '林月禾', at: 107990, kind: 'history', text: '林月禾是槐桥镇林家染坊的长女，擅调色，买东西爱占点便宜。', basis: 'fixed' },
        { holder: '林月禾', at: 108000, kind: 'plan', text: '她盼着拿自己的钱试染一缸细布。', basis: 'fixed' },
        { holder: '冯嫂', at: 108000, kind: 'doing', text: '冯嫂在晒场归整竹竿。', basis: 'proposal' },
        { holder: '冯嫂', at: 108000, kind: 'feeling', text: '冯嫂私下猜林家已经把染坊交了出去。', basis: 'fixed' },
        { holder: '冯嫂', at: 108000, kind: 'plan', text: '她想趁午后带儿子去拜木匠。', basis: 'fixed' },
      ],
    },
  });
  assert.equal(prep1.ok, true, JSON.stringify(prep1));
  assert.equal(prep1.mode, 'opening');
  assert.equal(prep1.formalStateWritten, false);
  assert.deepEqual(stage.asksIds(), ['scene-prep-brief'], '无资料时不问读源，只问一次提案确认');
  assert.equal(prep1.writer.fixed.length, 2);
  assert.equal(prep1.writer.direction.text, '乙：她的手艺到了别人的铺子里，还算不算数。');
  assert.deepEqual(prep1.writer.tentative, ['乙：她的手艺到了别人的铺子里，还算不算数。']);
  assert.equal(prep1.writer.protagonist, '林月禾');
  assert.equal(prep1.scene.protagonistInScene, true);
  assert.equal(prep1.writer.localFacts.length, 0, '无资料不猜编年史');
  const prep1Text = JSON.stringify(prep1);
  assert.equal(prep1Text.includes('冯嫂私下猜林家已经把染坊交了出去'), false, '旁人内心不进主笔本场回执');
  assert.equal(prep1Text.includes('冯嫂在晒场归整竹竿'), false, '逐人材料只随本人演员请求，不塞给主笔整份');
  assert.equal(stage.starts.length, 0, '备料/确认不派发演员');
  assert.deepEqual(await stage.files(), {}, '备料与确认不写盘');

  const shownPrep = stage.renderPrep({ action: 'prepare' }, prep1);
  assert.match(shownPrep, /本场备料已确认/u);
  assert.match(shownPrep, /保留未定：她最后留不留在镇上先别定。/u);
  assert.equal(shownPrep.includes('冯嫂私下猜林家已经把染坊交了出去'), false);

  // 5. 首章：prepare → review → preview（同版完整展示）。
  const prepared = await stage.opening('prepare', { chapterTitle: '第一章 接据', text: CH1 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal(prepared.revision, sha(CH1));
  assert.equal((await stage.opening('read', ref)).text, CH1);
  assert.equal((await stage.opening('review', { ...ref, verdict: 'pass', summary: '这一版读完，与原文逐字核对。', findings: [] })).ok, true);
  const shown = await stage.opening('preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, CH1);

  // 6. 拒绝记住：作者选“仅本次试读”→ 进度不变、不写书位。
  stage.queue('trial-progress-consent', question => labelsOf(question).find(label => label.includes('仅本次试读')));
  const refused = await stage.progress('remember', {});
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(stage.bookRows(), 0, '拒绝记住后没有产生试读进度');
  assert.equal(stage.ledger.filter(row => row.kind === 'progressCommit' && row.action === 'remember' && row.ok).length, 0);

  // 7. 真正经合成作者确认后记住这一版。
  stage.queue('trial-progress-consent', '记住这本书');
  const remembered = await stage.progress('remember', {});
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  assert.equal(stage.bookRows(), 1);

  // 8. 同一书位 start，冻结并展示两份互斥第二章（展示顺序：甲→乙）。
  const started1 = await stage.chapter('start', {});
  assert.equal(started1.ok, true, JSON.stringify(started1));
  assert.equal(started1.order, 1);
  assert.equal(started1.nextOrder, 2);
  assert.equal(started1.text, CH1);
  assert.equal(started1.material, null);

  async function offer(text) {
    const frozen = await stage.chapter('freeze', { chapterTitle: text.split('\n')[0], text });
    assert.equal(frozen.ok, true, JSON.stringify(frozen));
    const key = { draftId: frozen.draftId };
    assert.equal((await stage.chapter('read', key)).text, text);
    assert.equal((await stage.chapter('review', { ...key, verdict: 'pass', summary: '这一版读完。', findings: [] })).ok, true);
    const preview = await stage.chapter('preview', key);
    assert.equal(preview.ok, true, JSON.stringify(preview));
    assert.equal(preview.text, text);
    assert.equal(preview.revision, sha(text));
    return { frozen, preview };
  }
  const offA = await offer(CH2_A);
  const offB = await offer(CH2_B);
  assert.equal(offA.preview.chapterTitle, '第二章 南架让给织户');
  assert.equal(offB.preview.chapterTitle, '第二章 白布先晾');

  // 9. 取消选版：接点不动。
  stage.queue('trial-chapter-pick', question => cancelLabel(question));
  const cancelled = await stage.chapter('choose', {});
  assert.equal(cancelled.ok, false, JSON.stringify(cancelled));
  const afterCancel = await stage.chapter('start', {});
  assert.equal(afterCancel.ok, true, JSON.stringify(afterCancel));
  assert.equal(afterCancel.order, 1, '取消选版后仍是第一章接点');
  assert.equal(afterCancel.text, CH1);

  // 10. 真正单选：展示顺序是甲→乙，作者选乙（顺序错开）。
  stage.queue('trial-chapter-pick', question => {
    const labels = labelsOf(question);
    assert.ok(labels.some(label => label.includes('南架让给了水巷的织户')), '应展示甲稿摘录');
    assert.ok(labels.some(label => label.includes('林广当着众人说')), '应展示乙稿摘录');
    const selected = labels.find(label => label.includes('林广当着众人说'));
    assert.ok(selected !== undefined);
    return selected;
  });
  const chosen = await stage.chapter('choose', {});
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.action, 'choose');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '第二章 白布先晾');
  assert.equal(chosen.revision, sha(CH2_B));

  // 11. 下一章 start 只回已选乙稿原文。
  const started2 = await stage.chapter('start', {});
  assert.equal(started2.ok, true, JSON.stringify(started2));
  assert.equal(started2.order, 2);
  assert.equal(started2.nextOrder, 3);
  assert.equal(started2.chapterTitle, '第二章 白布先晾');
  assert.equal(started2.text, CH2_B);
  assert.equal(started2.revision, sha(CH2_B));
  assert.equal(started2.text.includes('下工时，林家还有两捆白布没晾'), false, '未选甲稿不进入下一章原材料');

  // 12. 未选稿的后果不能当历史：拿甲稿原句给已选乙稿的下一场，quote 在已选原文找不到 → 拒绝且不弹确认。
  const asksBefore = stage.asksIds().length;
  const wrongVersion = await stage.prep('prepare', {
    scene: {
      at: '七月初二·下工', place: '槐桥', day: 108000,
      people: ['林月禾', '冯嫂'], life: [],
      consequences: [{
        id: 'a-unselected', holder: '林月禾', kind: 'history', status: 'effective',
        text: '月禾把南架让给了水巷的织户。', quote: LINE_A,
      }],
    },
  });
  assert.equal(wrongVersion.ok, false, JSON.stringify(wrongVersion));
  assert.equal(wrongVersion.code, 'scene_prep_invalid');
  assert.equal(stage.asksIds().length, asksBefore, '被拒的后果不进入作者确认');
  assert.equal(JSON.stringify(wrongVersion).includes('下工时'), false, '拒绝不回显引文');
  assert.equal(stage.starts.length, 0);

  // 13. 主笔据已选乙稿原文整理本场后果 → 作者确认本场备料 → 有效/打算/判断分流。
  stage.queue('scene-prep-brief', question => labelsOf(question).find(label => label === '使用本场备料'));
  const prep3 = await stage.prep('prepare', {
    scene: {
      at: '七月初二·下工', place: '槐桥', day: 108000,
      people: ['林月禾', '冯嫂'],
      life: [
        { holder: '冯嫂', at: 108000, kind: 'doing', text: '冯嫂在晒场收竹竿。', basis: 'proposal' },
      ],
      consequences: [
        {
          id: 'b-authorize', holder: '林月禾', kind: 'history', status: 'effective',
          text: '林广当众说，往后染坊交给她掌管。', quote: LINE_B2,
        },
        {
          id: 'b-cloth', holder: '林月禾', kind: 'history', status: 'effective',
          text: '月禾先晾了林家的两捆白布。', quote: LINE_B1,
        },
        {
          id: 'b-plan', holder: '林月禾', kind: 'plan', status: 'plan',
          text: '她想把账先记清。', quote: LINE_B1,
        },
        {
          id: 'b-judgment', holder: '冯嫂', kind: 'feeling', status: 'judgment',
          text: '旁人嘀咕，往后南架都要听她的。', quote: LINE_B3,
        },
      ],
    },
  });
  assert.equal(prep3.ok, true, JSON.stringify(prep3));
  assert.equal(prep3.mode, 'continuation');
  assert.equal(prep3.selection.order, 2);
  assert.equal(prep3.selection.revision, sha(CH2_B));
  assert.equal(prep3.selection.generation >= 1, true);
  assert.deepEqual(prep3.writer.changes.map(item => item.id).sort(), ['b-authorize', 'b-cloth']);
  assert.deepEqual(prep3.writer.plans.map(item => item.id), ['b-plan']);
  assert.deepEqual(prep3.writer.judgments.map(item => item.id), ['b-judgment']);
  assert.ok(prep3.writer.protagonistThread.some(item => item.text.includes('往后染坊交给她掌管')), '主角线索据已选后果更新');
  assert.equal(JSON.stringify(prep3.writer.changes).includes('两捆白布没晾'), false, '甲的未晾结果不因同场材料串入乙版');
  const prep3Shown = stage.renderPrep({ action: 'prepare' }, prep3);
  assert.match(prep3Shown, /已选稿后果：有效 2 \/ 打算 1 \/ 判断 1/u);
  assert.match(prep3Shown, /\[只是打算\] 林月禾/u);
  assert.match(prep3Shown, /\[旁人判断\] 冯嫂/u);
  assert.match(prep3Shown, /\[已发生\] 林月禾：林广当众说/u);

  // 14. 用本场备料写第三章：freeze → read → review → preview（同版）。
  const frozen3 = await stage.chapter('freeze', { chapterTitle: '第三章 交托之后', text: CH3 });
  assert.equal(frozen3.ok, true, JSON.stringify(frozen3));
  const ref3 = { draftId: frozen3.draftId };
  assert.equal((await stage.chapter('read', ref3)).text, CH3);
  assert.equal((await stage.chapter('review', { ...ref3, verdict: 'pass', summary: '已读这一版。', findings: [] })).ok, true);
  const preview3 = await stage.chapter('preview', ref3);
  assert.equal(preview3.ok, true, JSON.stringify(preview3));
  assert.equal(preview3.order, 3);
  assert.equal(preview3.chapterTitle, '第三章 交托之后');
  assert.equal(preview3.text, CH3);
  assert.equal(preview3.revision, sha(CH3));

  // 15. 不选第三章：接点仍是已选的第二章；全程零演员、零资料落盘、零正式采用。
  const still2 = await stage.chapter('start', {});
  assert.equal(still2.ok, true, JSON.stringify(still2));
  assert.equal(still2.order, 2);
  assert.equal(still2.text, CH2_B);
  assert.equal(stage.starts.length, 0, '独写线全程没有演员调用');
  assert.equal(stage.resolveCalls.length, 0, '独写线没有额外模型调用');
  assert.deepEqual(await stage.files(), {}, '独写线不写任何工作区文件');
  assert.equal(stage.bookRows(), 1, '只有一份临时试读进度');
});
