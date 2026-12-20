/**
 * 全线 04 D 线：长篇选材、投递与经历接续的离线边界（只观察；不改生产代码）。
 *
 * 只用普通写作 apply（普通四开关 + entryScene:true，omit writing_adopt）注册出的真实
 * `writing_entry_scene` / `writing_opening_trial` / `writing_trial_progress` /
 * `writing_trial_chapter` 入口；宿主授权用既有离线替身脚本化，作者点击是替身的
 * `queue` 回答，不代表真人阅读或语义认可。全部人名、地点、材料与回包均为本文件
 * 自造的合成短句，不是任何真实作品或资料。
 *
 * 固定四件既有行为：
 *  D-01 同一份合成 Markdown，只取旧经历 vs 再加本人愿望，本人真实角色包只多出 plans；
 *       旁人的私下猜测只投给那位旁人，不进入主角的包。
 *  D-02 当前逐字引文核对只证明“引字在原文出现”：逐字真引文配夸大摘要可走到确认并投给演员；
 *       原文没有的假引文在读许可之后、提案确认之前被拒；fixed 缺 quote 同理。
 *  D-03 改场（救雨里进水材料）不要求旧愿望在场；配角自己的打算只投本人，入口不会把它
 *       自动当成拒绝；入场提案的 protagonist 必须在 people 里（与试读场景材料路径不同）。
 *  D-04 两份续章候选，作者选“临时代办”一版后，下一次 start 只回该版原文（顺序、修订也来自它）；
 *       未选版本、候选、读者理解都不在回执里；未绑定资料时 material 为 null。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeStage } from './support/entry-scene-r2-harness.mjs';

const MD_PATH = '资料/选材观察-合成.md';
const MD_TEXT = [
  '# 选材观察 D（离线合成，不是作品）',
  '',
  '主角是裴春。',
  '',
  '裴春跟舅舅学了八年制扇，扇上一直用舅舅的铺号。她盼着下一批能署自己的名。',
  '',
  '徐嫂私下猜裴春要和舅舅拆伙。这话她没告诉裴春。',
  '',
  '徐嫂要在六月前收齐去年赊出的竹料钱，给女儿交学费。',
  '',
  '县试改期的公文才在县里发出，尚未到镇。',
  '',
  '一位老客要订扇，问这回出了差错找谁。',
  '',
  '后院漏雨，两人正往高处移纸。',
  '',
  '舅舅出门前，把今天这笔订钱交给裴春，让她开张收据。',
  '',
  '往后铺里所有买卖都交裴春经手。',
  '',
  '镇上人都以为裴春已经接手了铺子。',
  '',
].join('\n');

const HISTORY = '裴春跟舅舅学了八年制扇，扇上一直用舅舅的铺号。';
const WISH = '她盼着下一批能署自己的名。';
const GUESS = '徐嫂私下猜裴春要和舅舅拆伙。';
const TUITION = '徐嫂要在六月前收齐去年赊出的竹料钱，给女儿交学费。';
const RAIN = '后院漏雨，两人正往高处移纸。';
const OLD_CUSTOMER = '一位老客要订扇，问这回出了差错找谁。';
const CH1 = '第一章 接据\n\n六月初一，老客上门订扇。舅舅出门前，把今天这笔订钱交给裴春，让她开张收据。裴春点清钱，写好收据，仍旧只管这一笔。\n';
const A_TEXT = '第二章 只办这一回\n\n裴春把今天的订钱点清，开好收据，只把这一笔记在纸上。舅舅说过，别的事都等他回来再定。\n';
const B_TEXT = '第二章 往后都交给她\n\n往后铺里所有买卖都交裴春经手。镇上人也都以为，裴春已经接手了铺子。\n';

const sha = text => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

async function dStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

function brief(people, extra = {}) {
  return {
    sourcePath: MD_PATH, owner: '作者选定·合成样本 D', cutoff: '开场前·合成',
    at: '六月初一·上午', place: '扇铺', protagonist: '裴春',
    locked: ['主角是裴春'], reserved: [], people, ...extra,
  };
}
const peiChun = life => ({ name: '裴春', life });
const uncle = (life = [{ kind: 'doing', basis: 'proposal', text: '舅舅正在铺里理账。' }]) => ({ name: '舅舅', life });
const auntXu = life => ({ name: '徐嫂', life });

const askIds = stage => stage.host.asks.map(request => request.questions[0].id);
function briefDetail(stage) {
  const question = stage.host.asks.map(request => request.questions[0]).filter(q => q.id === 'entry-scene-brief').at(-1);
  assert.ok(question !== undefined, '应问到 entry-scene-brief');
  return question.detail;
}

async function proposeMarkdown(stage, people, extra = {}) {
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', brief(people, extra));
  assert.equal(proposed.ok, true, `Markdown 入场提案应成功：${JSON.stringify(proposed)}`);
  return proposed;
}

async function rehearse(stage, actorReply) {
  stage.actorReply = actorReply ?? (async () => ({ outcome: 'silent', text: '' }));
  stage.queueConfirm('entry-scene-actors');
  return stage.entry('rehearse', {});
}

const startOf = (stage, actor) => {
  const call = stage.starts.find(item => item.actor === actor);
  assert.ok(call !== undefined, `应有 ${actor} 的演员请求`);
  return call;
};

/* -------------------------------------------------------------------------- */
/* D-01 同一来源：旧经历 vs 再取本人愿望；旁猜只投本人                         */
/* -------------------------------------------------------------------------- */

test('D-01 同一份合成 Markdown：只取旧经历/再取本人愿望只差 plans；旁人私猜不进主角包', async t => {
  const historyOnly = await dStage(t);
  const historyPei = [
    { kind: 'history', basis: 'fixed', text: HISTORY, quote: HISTORY },
    { kind: 'doing', basis: 'proposal', text: OLD_CUSTOMER },
  ];
  const one = await proposeMarkdown(historyOnly, [
    peiChun(historyPei),
    uncle(),
  ]);
  assert.equal(one.ok, true);
  assert.equal(one.mode, 'opening');
  assert.equal(one.formalStateWritten, false);
  assert.deepEqual(askIds(historyOnly), ['entry-scene-read', 'entry-scene-brief']);
  assert.deepEqual(Object.keys(await historyOnly.files()), [MD_PATH], 'propose 不写盘');
  const detailOne = briefDetail(historyOnly);
  assert.match(detailOne, /【history｜本人经历（history）】共 1 条/u);
  assert.match(detailOne, /【plans｜先前打算（plan）】共 0 条/u);
  assert.equal(detailOne.includes(WISH), false, '只取旧经历时提案卡不出现愿望');
  assert.ok(detailOne.includes('只证明引字在原文出现，不证明据此概括/关系/结论成立'),
    '提案卡自己写明引文核对不证明概括/结论成立');

  const first = await rehearse(historyOnly, async packet => (packet.actor === '裴春'
    ? { outcome: 'speak', text: '这一回出了差错，先找我。' }
    : { outcome: 'silent', text: '' }));
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.dispatched, 2);
  assert.equal(historyOnly.starts.length, 2);
  const pa = startOf(historyOnly, '裴春');
  assert.deepEqual(pa.packet.entryLife.history.map(item => item.text), [HISTORY]);
  assert.deepEqual(pa.packet.entryLife.plans, []);
  assert.equal(pa.prompt.includes(WISH), false, '未取的愿望不得出现在本人请求里');
  assert.equal(startOf(historyOnly, '舅舅').prompt.includes(HISTORY), false, '本人旧经历只投本人');

  const withWish = await dStage(t);
  const withWishPei = [
    ...historyPei,
    { kind: 'plan', basis: 'fixed', text: WISH, quote: WISH },
  ];
  const two = await proposeMarkdown(withWish, [
    peiChun(withWishPei),
    uncle(),
    auntXu([{ kind: 'feeling', basis: 'fixed', text: GUESS, quote: GUESS }]),
  ]);
  assert.equal(two.ok, true);
  assert.equal(two.basisCounts.fixed, 3);
  assert.equal(two.basisCounts.proposal, 2);
  assert.equal(two.basisCounts.rumor, 0);
  assert.equal(two.basisCounts.unknown, 0);
  assert.deepEqual(askIds(withWish), ['entry-scene-read', 'entry-scene-brief']);
  const detailTwo = briefDetail(withWish);
  assert.match(detailTwo, /【plans｜先前打算（plan）】共 1 条/u);
  assert.ok(detailTwo.includes(`文本：${WISH}`));
  assert.ok(detailTwo.includes(`引文：「${WISH}」`));
  assert.ok(detailTwo.includes(`文本：${GUESS}`), '提案卡逐人逐条展示，才看得出这是徐嫂的猜测');

  const second = await rehearse(withWish, async packet => {
    if (packet.actor === '裴春') return { outcome: 'speak', text: '这一回出了差错，先找我。' };
    if (packet.actor === '徐嫂') return { outcome: 'silent', text: '' };
    return { outcome: 'silent', text: '' };
  });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.dispatched, 3);
  const pb = startOf(withWish, '裴春');
  assert.deepEqual(pb.packet.entryLife.history, pa.packet.entryLife.history, '旧经历本身不变');
  assert.deepEqual(pb.packet.entryLife.plans, [{ text: WISH, basis: 'fixed' }]);
  assert.equal(pb.prompt.includes(WISH), true, '取到的本人愿望才投给本人');
  assert.equal(startOf(withWish, '舅舅').prompt.includes(WISH), false, '舅舅不得收到裴春的愿望');
  const xu = startOf(withWish, '徐嫂');
  assert.deepEqual(xu.packet.entryLife.feelings, [{ text: GUESS, basis: 'fixed' }]);
  assert.equal(xu.prompt.includes(GUESS), true, '徐嫂自己的猜测只在她自己的请求里');
  assert.equal(pb.prompt.includes(GUESS), false, '徐嫂私下猜测不得自动进入裴春请求');
  assert.equal(pb.prompt.includes('拆伙'), false);
  assert.equal(JSON.stringify(pb.packet).includes(GUESS), false);
  assert.equal(startOf(withWish, '舅舅').prompt.includes('拆伙'), false);
  assert.equal(withWish.starts.length, 3, '三人各一次，不重抽');
});

/* -------------------------------------------------------------------------- */
/* D-02 引文核对边界：真引文+夸大摘要；假引文；fixed 缺引文                    */
/* -------------------------------------------------------------------------- */

test('D-02 当前引文核对只证明逐字出现：夸大摘要可到投递，假引文在提案确认前被拒', async t => {
  // (a) 引文逐字真实，摘要却把“盼着署名”夸成“已经决定拆伙”：程序照样通过并投给演员。
  const exaggerated = '裴春已经决定下月自立门户，同舅舅拆伙。';
  const passStage = await dStage(t);
  const passed = await proposeMarkdown(passStage, [
    peiChun([
      { kind: 'history', basis: 'fixed', text: HISTORY, quote: HISTORY },
      { kind: 'plan', basis: 'fixed', text: exaggerated, quote: WISH },
    ]),
    uncle(),
  ]);
  assert.equal(passed.ok, true);
  const passDetail = briefDetail(passStage);
  assert.ok(passDetail.includes(`文本：${exaggerated}`));
  assert.ok(passDetail.includes(`引文：「${WISH}」`), '卡上有真实引文');
  assert.ok(passDetail.includes('只证明引字在原文出现，不证明据此概括/关系/结论成立'));
  const passReh = await rehearse(passStage);
  assert.equal(passReh.ok, true, JSON.stringify(passReh));
  assert.equal(passReh.dispatched, 2);
  assert.deepEqual(startOf(passStage, '裴春').packet.entryLife.plans,
    [{ text: exaggerated, basis: 'fixed' }], '夸大摘要被当作“先前打算”投给演员');
  assert.equal(startOf(passStage, '裴春').prompt.includes(exaggerated), true);

  // (b) 原文根本没有的假引文：读许可之后、提案确认之前被拒；无确认、无派发、不写盘。
  const fakeQuote = '裴春已经决定下月自立门户。';
  const fakeStage = await dStage(t);
  fakeStage.queueReadConfirm();
  const fake = await fakeStage.entry('propose', brief([
    peiChun([
      { kind: 'history', basis: 'fixed', text: HISTORY, quote: HISTORY },
      { kind: 'plan', basis: 'fixed', text: fakeQuote, quote: fakeQuote },
    ]),
    uncle(),
  ]));
  assert.equal(fake.ok, false);
  assert.equal(fake.code, 'entry_scene_invalid');
  assert.ok(fake.message.includes('未能在所选 Markdown 中逐字找到'), fake.message);
  assert.ok(fake.message.includes('未确认、未派发'), fake.message);
  assert.equal(fake.message.includes(fakeQuote), false, '拒绝不回显假引文');
  assert.equal(fake.message.includes(MD_PATH), false, '拒绝不回显来源路径');
  assert.deepEqual(askIds(fakeStage), ['entry-scene-read'], '只到读许可；没有提案确认');
  assert.equal(fakeStage.starts.length, 0);
  assert.deepEqual(Object.keys(await fakeStage.files()), [MD_PATH], '拒绝不写盘');

  // (c) basis=fixed 却没给 quote：同样在提案确认前拒绝，并给“补 quote 或改标”的恢复话。
  const missingStage = await dStage(t);
  missingStage.queueReadConfirm();
  const missing = await missingStage.entry('propose', brief([
    peiChun([{ kind: 'history', basis: 'fixed', text: HISTORY }]),
    uncle(),
  ]));
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'entry_scene_invalid');
  assert.ok(missing.message.includes('缺少逐字来源引文'), missing.message);
  assert.ok(missing.message.includes('请补 quote'), missing.message);
  assert.deepEqual(askIds(missingStage), ['entry-scene-read']);
  assert.equal(missingStage.starts.length, 0);
});

/* -------------------------------------------------------------------------- */
/* D-03 改场/改人；主角必须在 people 的入场限制                                */
/* -------------------------------------------------------------------------- */

test('D-03 改场救雨可完全不带旧愿望；配角的打算只投本人且不被当成拒绝；主角必须在场', async t => {
  // 改场：同一 Markdown，改成后院救雨；旧愿望不在任何人的材料/请求里。
  const rainStage = await dStage(t);
  const rain = await proposeMarkdown(rainStage, [
    peiChun([
      { kind: 'history', basis: 'fixed', text: HISTORY, quote: HISTORY },
      { kind: 'doing', basis: 'fixed', text: RAIN, quote: RAIN },
    ]),
    uncle([{ kind: 'doing', basis: 'proposal', text: '舅舅正在后院搬纸。' }]),
  ], { at: '六月初一·午后', place: '后院' });
  assert.equal(rain.ok, true);
  assert.equal(rain.at, '六月初一·午后');
  assert.deepEqual(rain.cast.map(item => item.name), ['裴春', '舅舅']);
  assert.equal(rain.cast[0].doing, RAIN, '改场后的手头事在提案回执里');
  const rainDetail = briefDetail(rainStage);
  assert.match(rainDetail, /地方：后院/u);
  assert.equal(rainDetail.includes(WISH), false);
  assert.match(rainDetail, /【plans｜先前打算（plan）】共 0 条/u);
  const rainReh = await rehearse(rainStage, async packet => (packet.actor === '裴春'
    ? { outcome: 'speak', text: '先把纸搬到梁上。' }
    : { outcome: 'act', text: '抱起一叠纸。' }));
  assert.equal(rainReh.ok, true, JSON.stringify(rainReh));
  assert.equal(rainReh.dispatched, 2);
  const rainPei = startOf(rainStage, '裴春');
  assert.deepEqual(rainPei.packet.entryLife.plans, []);
  assert.deepEqual(rainPei.packet.entryLife.doing, [{ text: RAIN, basis: 'fixed' }]);
  assert.equal(rainPei.prompt.includes(WISH), false, '改场后旧愿望可以完全不在场');
  assert.equal(startOf(rainStage, '舅舅').prompt.includes(WISH), false);

  // 改人：徐嫂另有要办的事（收竹料钱交学费）。她的打算只进她自己的包，不被程序当成拒绝。
  const xuStage = await dStage(t);
  await proposeMarkdown(xuStage, [
    peiChun([{ kind: 'history', basis: 'fixed', text: HISTORY, quote: HISTORY }]),
    uncle(),
    auntXu([{ kind: 'plan', basis: 'fixed', text: TUITION, quote: TUITION }]),
  ]);
  const xuReh = await rehearse(xuStage, async packet => (packet.actor === '徐嫂'
    ? { outcome: 'speak', text: '今年赊出去的竹料钱，六月前我得收齐。' }
    : { outcome: 'silent', text: '' }));
  assert.equal(xuReh.ok, true, JSON.stringify(xuReh));
  assert.equal(xuReh.formalStateWritten, false);
  assert.equal(xuReh.dispatched, 3);
  const xu = startOf(xuStage, '徐嫂');
  assert.deepEqual(xu.packet.entryLife.plans, [{ text: TUITION, basis: 'fixed' }]);
  assert.equal(xu.prompt.includes(TUITION), true);
  assert.equal(startOf(xuStage, '裴春').prompt.includes(TUITION), false, '配角自己的打算不投主角');
  assert.equal(startOf(xuStage, '舅舅').prompt.includes(TUITION), false);
  const xuRow = xuReh.rows.find(row => row.actor === '徐嫂');
  assert.equal(xuRow.state, 'candidate');
  assert.equal(xuRow.outcome, 'speak');
  assert.equal(JSON.stringify(xuReh).includes('拒绝'), false, '配角有顾虑不等于程序自动拒绝');

  // 入场提案的 hard boundary：protagonist 必须是 people 中一位；否则在问任何问题前拒绝。
  const absentStage = await dStage(t);
  const absent = await absentStage.entry('propose', brief([
    uncle([{ kind: 'doing', basis: 'proposal', text: '舅舅正在铺里理账。' }]),
    auntXu([{ kind: 'plan', basis: 'fixed', text: TUITION, quote: TUITION }]),
  ]));
  assert.equal(absent.ok, false);
  assert.equal(absent.code, 'entry_scene_invalid');
  assert.equal(absent.message, 'protagonist 必须是本场 people 中的一位');
  assert.deepEqual(askIds(absentStage), [], '拒绝前不问作者，不读来源');
  assert.equal(absentStage.starts.length, 0);
  assert.deepEqual(Object.keys(await absentStage.files()), [MD_PATH]);
});

/* -------------------------------------------------------------------------- */
/* D-04 成立文本 vs 未选版本：下章只凭已选文本                                 */
/* -------------------------------------------------------------------------- */

test('D-04 两版续章只选“临时代办”：下章 start 只回该版原文；未选/候选/读者理解不在回执', async t => {
  const stage = await dStage(t);

  // 首章原稿（原稿路径）：prepare → review pass → preview → 作者确认 remember。
  const prepared = await stage.opening('prepare', { chapterTitle: '第一章 接据', text: CH1 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const ref = { draftId: prepared.draftId, revision: prepared.revision };
  assert.equal(prepared.revision, sha(CH1));
  assert.equal((await stage.opening('review', { ...ref, verdict: 'pass', summary: '这一版读完。', findings: [] })).ok, true);
  const shown = await stage.opening('preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, CH1);
  stage.queue('trial-progress-consent', '记住这本书');
  assert.equal((await stage.progress('remember', {})).ok, true);
  assert.equal(stage.starts.length, 0, '首章原稿与记住进度不唤醒演员');

  // 下一章入口（未绑定《试读场景.json》）：只回首章已选文本；material 为 null。
  const started1 = await stage.chapter('start', {});
  assert.equal(started1.ok, true, JSON.stringify(started1));
  assert.equal(started1.order, 1);
  assert.equal(started1.nextOrder, 2);
  assert.equal(started1.text, CH1);
  assert.equal(started1.material, null, '未绑定资料时不提供地图/历史');

  // 两份候选：A=临时代办（只办这一回），B=正式接手 + 别人以为已接手。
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
  const offA = await offer(A_TEXT);
  const offB = await offer(B_TEXT);
  assert.equal(offA.preview.chapterTitle, '第二章 只办这一回');
  assert.equal(offB.preview.chapterTitle, '第二章 往后都交给她');

  // 作者选择：题面同时给出两份试稿的摘录，替身只点 A（临时代办）。
  stage.queue('trial-chapter-pick', question => {
    const labels = question.options.map(option => option.label);
    assert.ok(labels.some(label => label.includes('只把这一笔记在纸上')), '应展示 A 的摘录');
    assert.ok(labels.some(label => label.includes('往后铺里所有买卖都交裴春经手')), '应展示 B 的摘录');
    const selected = labels.find(label => label.includes('只把这一笔记在纸上'));
    assert.ok(selected !== undefined);
    return selected;
  });
  const chosen = await stage.chapter('choose', {});
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.action, 'choose');
  assert.equal(chosen.order, 2);
  assert.equal(chosen.chapterTitle, '第二章 只办这一回');
  assert.equal(chosen.revision, sha(A_TEXT));

  // 再 start（下一章的入口）：只回已选的 A 原文；B“正式接手/别人以为”不进来。
  const started2 = await stage.chapter('start', {});
  assert.equal(started2.ok, true, JSON.stringify(started2));
  assert.equal(started2.order, 2);
  assert.equal(started2.nextOrder, 3);
  assert.equal(started2.chapterTitle, '第二章 只办这一回');
  assert.equal(started2.text, A_TEXT, '下一章只凭已选文本');
  assert.equal(started2.revision, sha(A_TEXT));
  assert.equal(started2.material, null);
  assert.equal(started2.text.includes('往后铺里所有买卖'), false, '未选版本 B 的“正式接手”不得补入');
  assert.equal(started2.text.includes('镇上人也都以为'), false, '未选版本 B 的“别人以为已接手”不得补入');
  assert.equal(started2.text.includes('正式'), false);
  assert.equal(started2.text.includes('这一回出了差错，先找我。'), false, '演员候选不能补事实');
  assert.equal('reader' in started2, false, '没有读者理解字段');
  assert.equal('candidates' in started2, false, '没有候选字段');
  assert.equal('rows' in started2, false);
  assert.equal(stage.starts.length, 0, '整条续章路径没有演员候选进入下一章');
  assert.deepEqual(askIds(stage), ['trial-progress-consent', 'trial-chapter-pick']);
  assert.equal(offB.preview.text, B_TEXT, '未选版本只停留在它自己的预览与作者选择里');
});
