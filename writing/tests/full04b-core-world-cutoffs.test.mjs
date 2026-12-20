/**
 * 全线 04B 主控 · 已有世界历史/地图/消息经公开入口进入本场备料（C1/C2 成对对照）。
 *
 * 全部经真实 apply（普通四开关 + entryScene + scenePrep）的 writing_scene_prep.prepare；
 * 作者读源许可与逐项提案确认用合成问答替身；不派发演员、不联网、不调模型。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeCoreStage, labelsOf } from './support/full04b-core-fixture.mjs';
import { DYE_MD, dyeWorld, S1_SPACE } from './support/full04b-core-world-fixture.mjs';

const MD_PATH = '资料/染坊资料.md';

async function setup(t) {
  const stage = await makeCoreStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), DYE_MD, 'utf8');
  const talk = await stage.prep('conceive', { intent: 'discuss', premise: '写个架空的长故事。' });
  assert.equal(talk.ok, true, JSON.stringify(talk));
  const anchored = await stage.prep('conceive', {
    intent: 'scene',
    fixed: ['主角是槐桥镇林家染坊的长女。'],
    reserved: ['她最后留不留在镇上先别定。'],
    protagonist: { name: '林月禾', basis: 'author' },
  });
  assert.equal(anchored.ok, true, JSON.stringify(anchored));
  return stage;
}

async function prepareWithWorld(stage, { day, world, people = ['林月禾', '冯嫂'], confirm = true }) {
  if (confirm === true || confirm === 'read') {
    stage.queue('scene-prep-read', question => {
      assert.ok(labelsOf(question).includes('允许只读这份资料'));
      return '允许只读这份资料';
    });
  }
  if (confirm === true) {
    stage.queue('scene-prep-brief', question => {
      assert.ok(labelsOf(question).includes('使用本场备料'));
      return '使用本场备料';
    });
  }
  return stage.prep('prepare', {
    sourcePath: MD_PATH, owner: '作者', cutoff: '测试材料',
    scene: { at: `第${String(day)}日清早`, place: '槐桥', day, people, space: S1_SPACE, world },
  });
}

test('C1 截止日只改一天：稀疏规则 107999→9 次、108000→10 次；改初值或规则也真实改变可用材料', async t => {
  const stage = await setup(t);

  const before = await prepareWithWorld(stage, { day: 107999, world: dyeWorld() });
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.equal(before.writer.balances.renewals, 9, '第107999日为止只是第9次续订');
  assert.equal(before.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').length, 9);
  assert.equal(before.writer.localFacts.some(fact => fact.at === 108000), false, '不能提前看到还没发生的第10次');

  const after = await prepareWithWorld(stage, { day: 108000, world: dyeWorld() });
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.equal(after.writer.balances.renewals, 10, '第108000日满三百年，共10次');
  assert.equal(after.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').length, 10);
  const last = after.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').at(-1);
  assert.equal(last.at, 108000);
  assert.equal(JSON.stringify(before.writer).includes('covenant@108000'), false);
  assert.equal(JSON.stringify(after.writer).includes('covenant@108000'), true, '第10次以事实 id 记在108000当日');

  // 改初值一项：5 + 10 = 15，说明不是给样本写死 9/10。
  const raised = await prepareWithWorld(stage, { day: 108000, world: dyeWorld({ initial: { renewals: 5 } }) });
  assert.equal(raised.ok, true, JSON.stringify(raised));
  assert.equal(raised.writer.balances.renewals, 15);
  assert.equal(raised.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').length, 10,
    '生成的事实条数只由规则触发点决定，不由初值决定');

  // 改规则间隔：从每 10800 日改为每 21600 日 → 10800/32400/54000/75600/97200 共 5 次。
  const sparse = dyeWorld();
  sparse.rules = [{ ...sparse.rules[0], every: 21600 }];
  const wider = await prepareWithWorld(stage, { day: 108000, world: sparse });
  assert.equal(wider.ok, true, JSON.stringify(wider));
  assert.equal(wider.writer.balances.renewals, 5);
  assert.equal(wider.writer.localFacts.filter(fact => fact.text === '公晒场重订公约。').length, 5);
});

test('C2 只改截止/通行/收件/行止：到≠收；确收只进收件人片段；矛盾被拒绝；未来不泄漏', async t => {
  const stage = await setup(t);

  // 108000 发出、原路耗 2 日：最早 108002 抵达。
  const at108000 = await prepareWithWorld(stage, { day: 108000, world: dyeWorld() });
  assert.equal(at108000.ok, true, JSON.stringify(at108000));
  assert.deepEqual(at108000.writer.received, [], '第108000日刚发出，尚未抵达');
  const at108001 = await prepareWithWorld(stage, { day: 108001, world: dyeWorld() });
  assert.equal(at108001.ok, true, JSON.stringify(at108001));
  assert.deepEqual(at108001.writer.received, [], '第108001日尚未抵达，不能提前知道');
  assert.equal(JSON.stringify(at108001.writer).includes('春和号改到初八收布'), false, '未到片段不泄漏给主笔材料');

  const at108002 = await prepareWithWorld(stage, { day: 108002, world: dyeWorld() });
  assert.equal(at108002.ok, true, JSON.stringify(at108002));
  assert.equal(at108002.writer.received.length, 1);
  assert.equal(at108002.writer.received[0].holder, '冯嫂');
  assert.equal(at108002.writer.received[0].fragment, '春和号改到初八收布');
  assert.equal(JSON.stringify(at108002.writer.received).includes('只收六十匹'), false,
    '确收只到“春和号改到初八收布”这段，不补未收的“只收六十匹”');

  // 通行起日改到 108001：最早 108003；先看未签收版本，再看同日签收版本。
  const laterRoad = dyeWorld();
  laterRoad.roads = [{ ...laterRoad.roads[0], open: 108001 }];
  laterRoad.notices = [{ ...laterRoad.notices[0], received: null }];
  const late = await prepareWithWorld(stage, { day: 108002, world: laterRoad });
  assert.equal(late.ok, true, JSON.stringify(late));
  assert.deepEqual(late.writer.received, [], '开路晚一天，108002 还不是到达日');
  const laterRoadSigned = structuredClone(laterRoad);
  laterRoadSigned.notices = [{ ...laterRoadSigned.notices[0], received: 108003 }];
  const lateArrive = await prepareWithWorld(stage, { day: 108003, world: laterRoadSigned });
  assert.equal(lateArrive.ok, true, JSON.stringify(lateArrive));
  assert.equal(lateArrive.writer.received.length, 1, '第108003日抵达并签收后才可确收');

  // 未签收：同一日抵达，但 received=null → 不冒出亲闻。
  const unsigned = dyeWorld();
  unsigned.notices = [{ ...unsigned.notices[0], received: null }];
  const noReceipt = await prepareWithWorld(stage, { day: 108002, world: unsigned });
  assert.equal(noReceipt.ok, true, JSON.stringify(noReceipt));
  assert.deepEqual(noReceipt.writer.received, [], '已到未收不能算亲收');
  assert.equal(JSON.stringify(noReceipt.writer).includes('春和号改到初八收布'), false);

  // 未来消息（尚未发出）的任何字段都不出现。
  const future = dyeWorld();
  future.notices = [{ ...future.notices[0], depart: 108005, received: 108006 }];
  const notYet = await prepareWithWorld(stage, { day: 108002, world: future });
  assert.equal(notYet.ok, true, JSON.stringify(notYet));
  assert.deepEqual(notYet.writer.received, []);
  assert.equal(JSON.stringify(notYet.writer).includes('春和号'), false, '未来消息不泄漏');

  // 收件日人不在：冯嫂只住到108001，却声称108002在槐桥确收 → conflict，不默选。
  const absent = dyeWorld();
  absent.stays = absent.stays.map(row => (row.person === '冯嫂' ? { ...row, end: 108001 } : row));
  const asksBeforeBad = stage.asksIds().length;
  const briefAsksBefore = stage.asksIds().filter(id => id === 'scene-prep-brief').length;
  const absentReceipt = await prepareWithWorld(stage, { day: 108002, world: absent, confirm: 'read' });
  assert.equal(absentReceipt.ok, false, JSON.stringify(absentReceipt));
  assert.equal(absentReceipt.code, 'scene_prep_conflict');
  assert.equal(JSON.stringify(absentReceipt).includes('春和号'), false, '冲突拒绝不回显消息片段');

  // 改路仍自称 108002 已收：开通晚一天 → 最早108003，与确收日矛盾 → conflict。
  const contradictory = dyeWorld({ roads: [{ ...dyeWorld().roads[0], open: 108001 }] });
  const contradiction = await prepareWithWorld(stage, { day: 108003, world: contradictory, confirm: 'read' });
  assert.equal(contradiction.ok, false, JSON.stringify(contradiction));
  assert.equal(contradiction.code, 'scene_prep_conflict');
  assert.equal(stage.asksIds().length, asksBeforeBad + 2, '两项矛盾都只在读源后、提案确认前被拒，不追问演员费用');
  assert.equal(stage.asksIds().filter(id => id === 'scene-prep-brief').length, briefAsksBefore,
    '矛盾备料没有进入逐项提案确认');

  assert.equal(stage.starts.length, 0, '世界/消息对照全程不派发演员');
});
