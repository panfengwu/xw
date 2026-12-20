/**
 * 全线 04B 主控 · 授权试演线（合成长篇实际开发）。
 *
 * 开书 → 读源许可 → 本场备料逐项确认 → 另问演员费用 → 原执行器第一/第二拍
 * → 两次 retain 冻结二稿 → 作者单选甲 → 用已选甲的后果 + 第 108002 日世界
 * 重算第三场（全书主角林月禾缺席：只派冯嫂、韩五）→ 第二拍明确 change 开门
 * → 第三章同版预览。全部为合成材料与确定性演员替身，不联网、不调真实模型。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ACTORS_CONFIRM, ENTRY_BRIEF_CONFIRM, PREP_BRIEF_CONFIRM, PREP_READ_CONFIRM, CANCEL,
  labelsOf, cancelLabel, makeCoreStage,
} from './support/full04b-core-fixture.mjs';
import {
  CH1, CH2_A, CH2_B, CH3, DYE_MD, S1_SPACE, S3_SPACE, dyeWorld,
} from './support/full04b-core-world-fixture.mjs';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const MD_PATH = '资料/染坊资料.md';

const PREMISE = '写个架空的长故事。主角是槐桥本地人，染坊的长女，调色好，买东西爱占点便宜。她最后留不留在镇上先别定，别的你看着办。';
const FIXED = ['主角是槐桥本地人，染坊的长女，调色好，买东西爱占点便宜。', '主角叫林月禾，写她，不要换成她爹。'];
const RESERVED = ['她最后留不留在镇上先别定。'];

const LINE_LIN = '林月禾是槐桥镇林家染坊的长女，擅调色，买东西爱占点便宜。';
const LINE_WISH = '她想拿自己的钱试染一缸细布，这话还没对人说过。';
const LINE_FENG = '冯嫂管晒布。';
const LINE_PLAN = '她想趁午后带儿子去拜木匠，师傅还没答应收人。';
const LINE_GUESS = '冯嫂猜林广已把染坊交给了月禾。';
const LINE_HAN = '韩五在后巷等人开门，车上还有两捆湿布。';

async function withMarkdown(stage) {
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), DYE_MD, 'utf8');
}

async function conceive(stage) {
  const first = await stage.prep('conceive', { intent: 'discuss', premise: PREMISE, tentative: ['甲：先写一缸布的本钱怎么凑。'] });
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await stage.prep('conceive', {
    intent: 'scene', fixed: FIXED, delegated: ['别的你看着办'], reserved: RESERVED,
    protagonist: { name: '林月禾', basis: 'author' },
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  const third = await stage.prep('conceive', {
    direction: { text: '乙：她的手艺到了别人的铺子里，还算不算数。', whyNow: '一口蓝缸刚空出来。', uncertain: '能不能走通还说不准。' },
    tentative: ['乙：她的手艺到了别人的铺子里，还算不算数。'],
  });
  assert.equal(third.ok, true, JSON.stringify(third));
  return third;
}

function queueReadAndBrief(stage) {
  stage.queue('scene-prep-read', question => {
    const labels = labelsOf(question);
    assert.ok(labels.includes(PREP_READ_CONFIRM), JSON.stringify(labels));
    assert.ok(labels.includes(CANCEL));
    return PREP_READ_CONFIRM;
  });
  stage.queue('scene-prep-brief', question => {
    const labels = labelsOf(question);
    assert.ok(labels.includes(PREP_BRIEF_CONFIRM), JSON.stringify(labels));
    return PREP_BRIEF_CONFIRM;
  });
}

test('授权试演线：读源→逐项备料确认→两拍→二稿错序单选→主角缺席重算第三场→第三拍 change→第三章预览', async t => {
  const stage = await makeCoreStage(t);
  await withMarkdown(stage);
  const filesBefore = await stage.files();

  // 1. 构思：只聊方向 → 定名委托 → 主笔另换方向。
  await conceive(stage);

  // 2. 开书（首章）并记住进度，建立真实前章。
  const prepared = await stage.opening('prepare', { chapterTitle: '第一章 接据', text: CH1 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref1 = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal((await stage.opening('review', { ...ref1, verdict: 'pass', summary: '已读这一版。', findings: [] })).ok, true);
  assert.equal((await stage.opening('preview', ref1)).ok, true);
  stage.queue('trial-progress-consent', '记住这本书');
  assert.equal((await stage.progress('remember', {})).ok, true);
  const started1 = await stage.chapter('start', {});
  assert.equal(started1.ok, true, JSON.stringify(started1));
  assert.equal(started1.order, 1);
  assert.equal(started1.text, CH1);

  // 3. 本场备料（第一章之后、第二章之前）：真实读源 + 逐人逐条提案确认。
  queueReadAndBrief(stage);
  const prep1 = await stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '开场前',
    scene: {
      at: '七月初二·清早', place: '槐桥', day: 108000,
      people: ['林月禾', '冯嫂'],
      life: [
        { holder: '林月禾', at: 107990, kind: 'history', text: LINE_LIN, basis: 'fixed', quote: LINE_LIN },
        { holder: '林月禾', at: 108000, kind: 'plan', text: LINE_WISH, basis: 'fixed', quote: LINE_WISH },
        { holder: '冯嫂', at: 108000, kind: 'history', text: LINE_FENG, basis: 'fixed', quote: LINE_FENG },
        { holder: '冯嫂', at: 108000, kind: 'plan', text: LINE_PLAN, basis: 'fixed', quote: LINE_PLAN },
        { holder: '冯嫂', at: 108000, kind: 'feeling', text: LINE_GUESS, basis: 'fixed', quote: LINE_GUESS },
      ],
      space: S1_SPACE,
      world: dyeWorld(),
    },
  });
  assert.equal(prep1.ok, true, JSON.stringify(prep1));
  assert.equal(prep1.mode, 'continuation');
  assert.equal(prep1.selection.order, 1);
  assert.equal(prep1.selection.revision, sha(CH1));
  assert.deepEqual(
    stage.asksIds().filter(id => id.startsWith('scene-prep-')),
    ['scene-prep-read', 'scene-prep-brief'],
    '一次备料只问一次读源、一次逐项提案确认',
  );
  const readQuestion = stage.host.asks.map(request => request.questions[0]).filter(q => q.id === 'scene-prep-read').at(-1);
  const briefQuestion = stage.host.asks.map(request => request.questions[0]).filter(q => q.id === 'scene-prep-brief').at(-1);
  assert.ok(readQuestion.detail.includes(MD_PATH));
  assert.equal(readQuestion.detail.includes(LINE_LIN), false, '读源许可题面不泄露正文');
  assert.ok(briefQuestion.detail.includes(LINE_GUESS), '逐人逐条提案确认能看见冯嫂自己的猜测');
  assert.ok(briefQuestion.detail.includes(LINE_WISH));
  assert.ok(briefQuestion.detail.includes('只证明引字在原文出现'), '提案确认自陈引文只证字面');
  assert.ok(briefQuestion.detail.includes('林月禾'), '全书主角写在提案里');

  // 主笔可见 vs 逐人私有：主笔回执不含任何逐人 privately-listed life 原文。
  const prep1Json = JSON.stringify(prep1);
  assert.equal(prep1Json.includes(LINE_GUESS), false, '旁人猜测不进主笔本场回执');
  assert.equal(prep1Json.includes(LINE_FENG), false, '配角本人生活不整份塞给主笔');
  assert.deepEqual(prep1.writer.protagonistThread.map(item => item.text), [LINE_LIN, LINE_WISH], '主角线索只以本人线索进主笔视角');
  assert.equal(JSON.stringify(prep1.cast).includes(LINE_WISH), false);
  assert.equal(prep1.writer.fixed.length, 2);
  assert.equal(prep1.writer.direction.text, '乙：她的手艺到了别人的铺子里，还算不算数。');
  assert.equal(prep1.scene.protagonist, '林月禾');
  assert.equal(prep1.scene.protagonistInScene, true);
  assert.deepEqual(prep1.scene.people, ['林月禾', '冯嫂']);
  assert.equal(prep1.writer.received.length, 0, '第108000日信在路上，未到未收');
  assert.equal(prep1.writer.balances.renewals, 10, '第108000日为止共10次重订');
  assert.equal(prep1.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').length, 10);
  assert.equal(stage.starts.length, 0, '备料确认不派发演员');

  // 4. 另问演员费用 → 原执行器第一拍：只按本人材料投递，同一场不共享见闻（待第二场空间对照）。
  stage.queue('entry-scene-actors', question => {
    assert.ok(labelsOf(question).includes(ACTORS_CONFIRM));
    return ACTORS_CONFIRM;
  });
  stage.actorReply = async packet => {
    if (packet.actor === '林月禾') return { outcome: 'speak', text: '这口蓝缸我今天先试一缸细布。' };
    if (packet.actor === '冯嫂') return { outcome: 'speak', text: '南架上的布还没收，等日头过了再说。' };
    return { outcome: 'silent', text: '' };
  };
  const first = await stage.entry('rehearse', {});
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.briefId, prep1.briefId, '原入口回执沿用同一份已确认备料');
  assert.equal(first.dispatched, 2);
  assert.equal(stage.starts.length, 2);
  const startLin = stage.starts.find(item => item.actor === '林月禾');
  const startFeng = stage.starts.find(item => item.actor === '冯嫂');
  assert.ok(startLin && startFeng);
  assert.deepEqual(startLin.packet.situation.present, ['冯嫂']);
  assert.deepEqual(startFeng.packet.situation.present, ['林月禾']);
  assert.deepEqual(startLin.packet.entryLife.plans.map(item => item.text), [LINE_WISH]);
  assert.equal(JSON.stringify(startLin.packet).includes(LINE_GUESS), false, '冯嫂的猜测不进林月禾的包');
  assert.equal(JSON.stringify(startFeng.packet).includes(LINE_WISH), false, '林月禾的私愿不进冯嫂的包');
  assert.ok(JSON.stringify(startFeng.packet).includes(LINE_GUESS), '冯嫂自己的猜测只到她本人');
  assert.equal(startLin.packet.entryLife.plans.some(item => item.text.includes('乙：她的手艺')), false, '整段全书方向不投演员');
  assert.equal(startLin.prompt.includes('保留未定'), false);
  assert.equal(JSON.stringify(stage.prompts).includes('她最后留不留在镇上先别定'), false, 'reserved 不投演员');

  // 5. 第二拍：明选并转送林月禾的话给冯嫂（同场可见可听、heard 整句）。
  const linRow = first.rows.find(row => row.actor === '林月禾');
  const fengRow = first.rows.find(row => row.actor === '冯嫂');
  assert.equal(linRow.ref !== undefined, true);
  assert.equal(fengRow.ref !== undefined, true);
  const second = await stage.entry('respond', {
    selected: [linRow.ref, fengRow.ref],
    deliveries: [{
      ref: linRow.ref, to: '冯嫂', channel: 'heard', fragment: '这口蓝缸我今天先试一缸细布。', recognized: true,
    }],
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(stage.starts.length, 4, '第二拍每人至多一次');
  assert.deepEqual(second.retainable.sort(), [linRow.ref, fengRow.ref].sort());
  const secondFeng = stage.starts.at(-2).actor === '冯嫂' ? stage.starts.at(-2) : stage.starts.at(-1);
  assert.ok(JSON.stringify(secondFeng.packet.perceived).includes('这口蓝缸我今天先试一缸细布。'), '明选的整句确到冯嫂本人');
  const secondLin = stage.starts.at(-2).actor === '林月禾' ? stage.starts.at(-2) : stage.starts.at(-1);
  assert.equal(JSON.stringify(secondLin.packet).includes('南架上的布还没收'), false, '未转送的冯嫂那句不到林月禾');
  assert.equal(second.dispatched, 4);

  // 6. 两道互斥第二章候选：作者先看甲再选乙？这里展示甲→乙、选甲（顺序错开）。
  async function offer(text, retain) {
    const frozen = await stage.chapter('freeze', { chapterTitle: text.split('\n')[0], text, retain });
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
  const offA = await offer(CH2_A, [linRow.ref]);
  const offB = await offer(CH2_B, [linRow.ref]);
  assert.equal(offA.preview.chapterTitle, '第二章 蓝缸先试');
  assert.equal(offB.preview.chapterTitle, '第二章 先收南架');

  stage.queue('trial-chapter-pick', question => {
    const labels = labelsOf(question);
    assert.ok(labels.some(label => label.includes('蓝缸先试')), '应展示甲稿摘录');
    assert.ok(labels.some(label => label.includes('先收南架')), '应展示乙稿摘录');
    const selected = labels.find(label => label.includes('蓝缸先试'));
    assert.ok(selected !== undefined);
    return selected;
  });
  const chosen = await stage.chapter('choose', {});
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '第二章 蓝缸先试');
  assert.equal(chosen.revision, sha(CH2_A));

  // 7. 选定稿进入第三章：start 只回甲的原文；用第108002日世界与甲的后果重算本场。
  const started2 = await stage.chapter('start', {});
  assert.equal(started2.ok, true, JSON.stringify(started2));
  assert.equal(started2.order, 2);
  assert.equal(started2.text, CH2_A);
  assert.equal(started2.text.includes('把南架上林家的布收了'), false, '未选乙稿不能进下一章');

  queueReadAndBrief(stage);
  const prep3 = await stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '第二章下工后',
    scene: {
      at: '七月初二·下工', place: '槐桥', day: 108002,
      people: ['冯嫂', '韩五'],
      life: [
        { holder: '冯嫂', at: 108000, kind: 'plan', text: LINE_PLAN, basis: 'fixed', quote: LINE_PLAN },
        { holder: '冯嫂', at: 108000, kind: 'feeling', text: LINE_GUESS, basis: 'fixed', quote: LINE_GUESS },
        { holder: '韩五', at: 108000, kind: 'doing', text: LINE_HAN, basis: 'fixed', quote: LINE_HAN },
      ],
      space: S3_SPACE,
      world: dyeWorld(),
      consequences: [
        {
          id: 'a-rank', holder: '冯嫂', kind: 'doing', status: 'effective',
          text: '冯嫂把晒场竹竿收了一捆。', quote: '冯嫂没有拦她，只把晒场的竹竿收了一捆。',
        },
        {
          id: 'a-try', holder: '林月禾', kind: 'history', status: 'effective',
          text: '林月禾说要先试染一缸细布。', quote: '这口蓝缸我今天先试一缸细布。',
        },
      ],
    },
  });
  assert.equal(prep3.ok, true, JSON.stringify(prep3));
  assert.equal(prep3.mode, 'continuation');
  assert.equal(prep3.selection.order, 2);
  assert.equal(prep3.selection.revision, sha(CH2_A));
  assert.equal(prep3.scene.protagonist, '林月禾', '书的主角始终是林月禾');
  assert.equal(prep3.scene.protagonistInScene, false, '本场取景不含主角，不是把书的主角换掉');
  assert.deepEqual(prep3.scene.people, ['冯嫂', '韩五']);
  assert.deepEqual(prep3.writer.changes.map(item => item.id).sort(), ['a-rank', 'a-try']);
  assert.ok(prep3.writer.protagonistThread.some(item => item.text.includes('先试染一缸细布')), '缺席主角的线索仍归主角本人线索（只给主笔）');
  assert.equal(prep3.writer.balances.renewals, 10);
  assert.equal(prep3.writer.received.length, 1, '第108002日确收一封信');
  assert.equal(prep3.writer.received[0].holder, '冯嫂');
  assert.equal(prep3.writer.received[0].fragment, '春和号改到初八收布');
  assert.equal(JSON.stringify(prep3.writer.received).includes('只收六十匹'), false, '确收只有片段，不补未收内容');
  const prep3Json = JSON.stringify(prep3);
  assert.equal(prep3Json.includes(LINE_GUESS), false, '旁人猜测不进主笔回执');
  assert.equal(prep3.writer.protagonistThread.some(item => item.text === '这口蓝缸我今天先试一缸细布。'), false,
    '演员台词原文不当作主角线索的新事实（只以 consequences 的概括进入）');

  // 8. 主角缺席场：只派冯嫂、韩五；空间有向决定谁看得见谁。
  stage.queue('entry-scene-actors', question => {
    assert.ok(labelsOf(question).includes(ACTORS_CONFIRM));
    return ACTORS_CONFIRM;
  });
  const startsBefore = stage.starts.length;
  stage.actorReply = async packet => {
    if (packet.actor === '韩五') return { outcome: 'act', text: '韩五抬手推开木门。' };
    if (packet.actor === '冯嫂') return { outcome: 'silent', text: '' };
    return { outcome: 'silent', text: '' };
  };
  const s3first = await stage.entry('rehearse', {});
  assert.equal(s3first.ok, true, JSON.stringify(s3first));
  assert.equal(s3first.dispatched, 2);
  const newStarts = stage.starts.slice(startsBefore);
  assert.deepEqual(newStarts.map(item => item.actor).sort(), ['冯嫂', '韩五'].sort(), '只派本场两人，不派缺席主角');
  assert.equal(stage.starts.filter(item => item.actor === '林月禾').length, 2, '林月禾只在第一场被派过，第三场零派发');
  const s3Han = newStarts.find(item => item.actor === '韩五');
  const s3Feng = newStarts.find(item => item.actor === '冯嫂');
  assert.deepEqual(s3Han.packet.situation.present, [], '冯嫂在暗处、方向不可见：韩五看不到冯嫂');
  assert.deepEqual(s3Feng.packet.situation.present, ['韩五'], '韩五→冯嫂可见：冯嫂看到韩五');
  assert.ok(JSON.stringify(s3Feng.packet.entryLife.history).includes('春和号改到初八收布'), '确收只进收件人冯嫂的包');
  assert.equal(JSON.stringify(s3Han.packet).includes('春和号改到初八收布'), false, '未收的韩五不知道这封信');
  assert.equal(JSON.stringify(s3Han.packet).includes('只收六十匹'), false);
  assert.deepEqual(s3Feng.packet.entryLife.history.map(item => item.text), ['春和号改到初八收布'], '信只是片段，不补未收内容');
  assert.equal(JSON.stringify(s3Han.packet).includes('冯嫂把晒场竹竿收了一捆'), false, '冯嫂的后果不进韩五的包');
  assert.equal(JSON.stringify(s3Feng.packet).includes('先试染一缸细布'), false, '缺席主角的后果不进本场任何人的包');
  assert.ok(JSON.stringify(s3Feng.packet).includes('冯嫂把晒场竹竿收了一捆'), '冯嫂自己的后果到她本人');
  assert.deepEqual(s3Feng.packet.entryLife.plans.map(item => item.text), [LINE_PLAN]);
  assert.deepEqual(s3Feng.packet.entryLife.feelings.map(item => item.text), [LINE_GUESS]);
  assert.ok(JSON.stringify(s3Feng.packet).includes('先试染一缸细布') === false);

  // 9. 第二拍：只按已选的外显动作 + 明确 change 更新位置/注意者/可达。
  const hanRow = s3first.rows.find(row => row.actor === '韩五');
  assert.equal(hanRow.outcome, 'act');
  const s3second = await stage.entry('respond', {
    selected: [hanRow.ref],
    deliveries: [{
      ref: hanRow.ref, to: '冯嫂', channel: 'saw', fragment: '韩五抬手推开木门。', recognized: true,
    }],
    changes: [{
      ref: hanRow.ref, actor: '韩五', location: '门内', noticedBy: ['冯嫂'],
      reach: [
        { from: '韩五', to: '冯嫂', sight: true, hearing: 'clear' },
        { from: '冯嫂', to: '韩五', sight: true, hearing: 'clear' },
      ],
    }],
  });
  assert.equal(s3second.ok, true, JSON.stringify(s3second));
  assert.equal(stage.starts.length - startsBefore, 4, '两拍各两位，不重抽');
  const s3SecondHan = stage.starts.slice(startsBefore + 2).find(item => item.actor === '韩五');
  const s3SecondFeng = stage.starts.slice(startsBefore + 2).find(item => item.actor === '冯嫂');
  assert.equal(s3SecondHan.packet.situation.location, '门内');
  assert.ok(s3SecondHan.packet.situation.noticedChanges?.some(item => item.actor === '韩五' && item.to === '门内'),
    '明确变化后韩五本人才知道自己的新位置');
  assert.ok(s3SecondFeng.packet.situation.noticedChanges?.some(item => item.actor === '韩五' && item.to === '门内'),
    '冯嫂是唯一被明确列为注意到变化者，收到 change 记录');
  assert.equal(s3SecondHan.packet.situation.doing, undefined, '位置变了且未给 doing：不再沿用入场时手头的事');

  // 10. 第三章：保留第二拍已选动作 → freeze/read/review/preview 同版；不再选仍接第二章。
  const retain3 = s3second.retainable;
  assert.deepEqual(retain3, [hanRow.ref]);
  const frozen3 = await stage.chapter('freeze', { chapterTitle: '第三章 门缝之后', text: CH3, retain: retain3 });
  assert.equal(frozen3.ok, true, JSON.stringify(frozen3));
  const ref3 = { draftId: frozen3.draftId };
  assert.equal((await stage.chapter('read', ref3)).text, CH3);
  assert.equal((await stage.chapter('review', { ...ref3, verdict: 'pass', summary: '已读这一版。', findings: [] })).ok, true);
  const preview3 = await stage.chapter('preview', ref3);
  assert.equal(preview3.ok, true, JSON.stringify(preview3));
  assert.equal(preview3.order, 3);
  assert.equal(preview3.chapterTitle, '第三章 门缝之后');
  assert.equal(preview3.text, CH3);
  assert.equal(preview3.revision, sha(CH3));
  const still2 = await stage.chapter('start', {});
  assert.equal(still2.ok, true, JSON.stringify(still2));
  assert.equal(still2.order, 2);
  assert.equal(still2.text, CH2_A, '未选第三章，接点仍是已选第二章');

  // 11. 只读这一份资料：除作者选定 Markdown 与临时试读进度，工作区没有新文件。
  const filesAfter = await stage.files();
  assert.deepEqual(Object.keys(filesAfter), Object.keys(filesBefore), '不新增工作区文件（无试读场景.json 等）');
  assert.equal(filesAfter[MD_PATH], filesBefore[MD_PATH], '资料未被改动');
  assert.equal(stage.bookRows(), 1);
  assert.equal(stage.starts.filter(item => item.actor === '林月禾').length, 2);
});

test('拒绝读源：不读正文、不再问提案确认、不派发、不追问演员费用', async t => {
  const stage = await makeCoreStage(t);
  await withMarkdown(stage);
  await conceive(stage);
  const filesBefore = await stage.files();

  stage.queue('scene-prep-read', question => cancelLabel(question));
  const refused = await stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '开场前',
    scene: { at: '七月初二·清早', place: '槐桥', day: 108000, people: ['林月禾', '冯嫂'], life: [] },
  });
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(refused.code, 'scene_prep_declined');
  assert.deepEqual(stage.asksIds(), ['scene-prep-read'], '拒读后没有提案确认，更没问演员费');
  assert.equal(stage.starts.length, 0);
  assert.equal(JSON.stringify(refused).includes(LINE_LIN), false, '拒绝不回显来源正文');
  assert.deepEqual(await stage.files(), filesBefore);
  // 没有备料，原入口 rehearse 也不能凭空启动：不问作者、不派发。
  const orphan = await stage.entry('rehearse', {});
  assert.equal(orphan.ok, false, JSON.stringify(orphan));
  assert.equal(stage.starts.length, 0);
  assert.deepEqual(stage.asksIds(), ['scene-prep-read']);
});

test('拒付演员费：备料确认完成但作者不允许试演 → 零启动、零模型调用；同意后才派发', async t => {
  const stage = await makeCoreStage(t);
  await withMarkdown(stage);
  await conceive(stage);
  queueReadAndBrief(stage);
  const prep = await stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '开场前',
    scene: {
      at: '七月初二·清早', place: '槐桥', day: 108000, people: ['林月禾', '冯嫂'],
      life: [
        { holder: '林月禾', at: 107990, kind: 'history', text: LINE_LIN, basis: 'fixed', quote: LINE_LIN },
        { holder: '冯嫂', at: 108000, kind: 'history', text: LINE_FENG, basis: 'fixed', quote: LINE_FENG },
      ],
      space: S1_SPACE,
    },
  });
  assert.equal(prep.ok, true, JSON.stringify(prep));
  assert.equal(stage.starts.length, 0);

  stage.queue('entry-scene-actors', question => cancelLabel(question));
  const refused = await stage.entry('rehearse', {});
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(refused.code, 'entry_scene_declined');
  assert.equal(stage.starts.length, 0, '没有许可时实际启动数为 0');
  assert.equal(stage.resolveCalls.length, 0, '没有许可时不产生模型调用配置解析');
  const asksAfterRefusal = stage.asksIds().length;

  // 同一份已确认备料，作者这次同意：才真正派发两位。
  stage.queue('entry-scene-actors', question => {
    assert.ok(labelsOf(question).includes(ACTORS_CONFIRM));
    return ACTORS_CONFIRM;
  });
  stage.actorReply = async () => ({ outcome: 'silent', text: '' });
  const allowed = await stage.entry('rehearse', {});
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  assert.equal(allowed.dispatched, 2, '同意后实际启动 2 位');
  assert.equal(stage.starts.length, 2);
  assert.equal(stage.starts.every(item => ['林月禾', '冯嫂'].includes(item.actor)), true);
  assert.ok(stage.asksIds().length > asksAfterRefusal, '同意前另问演员费');
});
