/**
 * F3 角色独立视角：身份绑定与材料包白名单。
 *
 * 验证发出去的只有本人可用的事实与本人实际感知；上游 withheld、旧引文、
 * 隐藏计数、他人私念、作者观察和版本元数据都不进材料包。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  actorPrompt,
  buildActorPacket,
  openStageScene,
  validateSceneIdentity,
} from '../dist/index.js';
import { packetOf, createFakeActorRuntime } from './support/fake-actor-runtime.mjs';

const registeredIdentity = {
  sessionId: 'session-writer-1',
  workspaceKey: 'C:/work/book-a',
  registered: true,
  opening: false,
  projectId: 'project-1',
  branchId: 'main',
  continuationId: 'cont-1',
  predecessor: { chapterId: 'ch-8', revisionId: `sha256:${'a'.repeat(64)}`, order: 8 },
};

const openingIdentity = {
  sessionId: 'session-writer-1',
  workspaceKey: 'C:/work/book-a',
  registered: false,
  opening: true,
};

const sceneInput = {
  location: '渡口',
  viewpoint: '贴身第三人称，写冯老六',
  participants: [
    { holder: '冯老六', feedback: 'now', position: '两只空桶搁在脚边' },
    { holder: '阿满', feedback: 'now' },
    { holder: '青舟', feedback: 'later' },
  ],
  unresolved: ['巡检这句话什么时候传到村正', '井水什么时候清'],
};

test('F3 身份绑定：登记作品要有真实作品/支线/任务/前章；未登记首章不能冒充已登记', () => {
  assert.deepEqual(validateSceneIdentity(registeredIdentity), { ok: true });
  assert.equal(validateSceneIdentity(openingIdentity).ok, true);
  const short = validateSceneIdentity({ ...registeredIdentity, predecessor: undefined });
  assert.equal(short.ok, false);
  assert.equal(short.code, 'stage_identity_unregistered_claim');
  const fake = validateSceneIdentity({ ...openingIdentity, continuationId: 'cont-1' });
  assert.equal(fake.ok, false);
  assert.equal(fake.code, 'stage_identity_unregistered_claim');
  const fakeChapter = validateSceneIdentity({ ...openingIdentity, predecessor: registeredIdentity.predecessor });
  assert.equal(fakeChapter.ok, false);
  assert.equal(fakeChapter.code, 'stage_identity_unregistered_claim');

  const registeredScene = openStageScene({ ...registeredIdentity, sceneId: 'scene-1' }, sceneInput, '2026-01-01T00:00:00.000Z');
  assert.equal(registeredScene.ok, true, JSON.stringify(registeredScene));
  const openingScene = openStageScene({ ...openingIdentity, sceneId: 'scene-2' }, sceneInput, '2026-01-01T00:00:00.000Z');
  assert.equal(openingScene.ok, true, JSON.stringify(openingScene));
  assert.equal(openingScene.scene.registered, false);
  assert.equal(openingScene.scene.predecessor, undefined);
});

test('F3 材料包只收本人可用内容：withheld、已忘、他人私念、无来源条目一律不进', () => {
  const built = buildActorPacket({
    actor: '冯老六',
    location: '渡口',
    viewpoint: '贴身第三人称',
    doing: '两只空桶搁在脚边',
    present: ['阿满', '巡检'],
    knowledge: [
      { text: '柳嫂当面改口，说交给她指着的伙计。', acquisition: 'witnessed', belief: 'believes', memory: 'remembers' },
      { text: '这条该被上游扣下', acquisition: 'heard', withheld: 'source_unverified' },
      { text: '这条已经明确忘了', acquisition: 'heard', memory: 'forgot' },
      { text: '这条没有来源渠道', belief: 'believes' },
      { acquisition: 'heard' },
    ],
    relationships: [
      { direction: 'self', person: '柳嫂', change: '他更信她当面说的话', cause: '她当面改了口' },
      { direction: 'incoming', person: '阿满', perception: '阿满说他明早还来挑水' },
      { direction: 'incoming', person: '巡检', change: '巡检对他起了疑心' },
      { direction: 'sideways', person: '村正', change: '不在白名单的方向' },
    ],
    perceptions: [
      { holder: '冯老六', channel: 'heard', fragment: '明早还让不让挑水', basis: '巡检就在面前问话' },
      { holder: '冯老六', channel: 'saw', fragment: '门槛边有只鞋' },
      { holder: '阿满', channel: 'heard', fragment: '这是阿满听见的，不该给他', basis: '同处渡口' },
    ],
  });

  const packet = built.packet;
  assert.deepEqual(Object.keys(packet).sort(), ['actor', 'memories', 'perceived', 'relationships', 'situation', 'version']);
  assert.equal(packet.actor, '冯老六');
  assert.deepEqual(packet.memories, [
    { text: '柳嫂当面改口，说交给她指着的伙计。', channel: 'witnessed', belief: 'believes', memory: 'remembers' },
  ]);
  assert.deepEqual(packet.relationships, [
    { direction: 'self', person: '柳嫂', change: '他更信她当面说的话', cause: '她当面改了口' },
    { direction: 'incoming', person: '阿满', perception: '阿满说他明早还来挑水' },
  ]);
  assert.deepEqual(packet.perceived, [
    { channel: 'heard', fragment: '明早还让不让挑水' },
  ]);
  assert.deepEqual(packet.situation, {
    location: '渡口', present: ['阿满', '巡检'], doing: '两只空桶搁在脚边',
  });

  const text = JSON.stringify(packet);
  for (const canary of ['这条该被上游扣下', '这条已经明确忘了', '这条没有来源渠道', '巡检对他起了疑心',
    '不在白名单的方向', '这是阿满听见的，不该给他', 'withheld', 'source_unverified', 'basisQuote',
    'chapterId', 'revisionId', 'counts', 'hidden', 'projectId', 'continuationId', 'sessionId']) {
    assert.equal(text.includes(canary), false, `材料包泄漏了：${canary}`);
  }
  assert.ok(built.drops.some(drop => drop.reason === 'withheld_upstream'));
  assert.ok(built.drops.some(drop => drop.reason === 'forgotten'));
  assert.ok(built.drops.some(drop => drop.reason === 'not_mine'));
  assert.ok(built.drops.every(drop => !text.includes(String(drop.reason))), '裁剪原因只给主写手，不在材料包内');
});

test('F3 一条只说半句：材料包只带半句，不夹带整句或他人的版本', () => {
  const built = buildActorPacket({
    actor: '阿满',
    location: '渡口',
    present: ['冯老六'],
    perceptions: [
      { holder: '阿满', channel: 'half_heard', fragment: '回去告诉村正', basis: '隔着雨声，只听见后半句' },
    ],
  });
  assert.deepEqual(built.packet.perceived, [
    { channel: 'half_heard', fragment: '回去告诉村正' },
  ]);
  const text = JSON.stringify(built.packet);
  assert.equal(text.includes('不许擅自过河'), false);
});

test('F3 材料包不含写手意图与过程元数据；请求消息只有材料包', () => {
  const built = buildActorPacket({
    actor: '冯老六',
    location: '渡口',
    present: ['巡检'],
    knowledge: [{ text: '他记得自己一早挑了两趟水。', acquisition: 'witnessed' }],
  });
  const prompt = actorPrompt(built.packet);
  assert.match(prompt, /^只反应眼前这一拍。/u);
  assert.match(prompt, /本角色材料/u);
  assert.equal(prompt.includes('写手'), false);
  assert.equal(prompt.includes('这一场在全书'), false);
  assert.equal(prompt.includes('beat'), false);
  const parsed = JSON.parse(prompt.slice(prompt.indexOf('：\n') + 2));
  assert.deepEqual(parsed, built.packet);
});

test('F3 同人跨场景：材料随本场接点变化，旧场材料不自动带入', () => {
  const first = buildActorPacket({
    actor: '冯老六', location: '渡口', present: ['巡检'],
    knowledge: [{ text: '他记得巡检问过明天还让不让挑水。', acquisition: 'heard' }],
  });
  const second = buildActorPacket({
    actor: '冯老六', location: '村口', present: ['村正'],
    knowledge: [{ text: '他记得村正问他巡检说了什么。', acquisition: 'heard' }],
  });
  assert.doesNotMatch(JSON.stringify(second.packet), /明天还让不让挑水/u);
  assert.match(JSON.stringify(first.packet), /明天还让不让挑水/u);
  const runtime = createFakeActorRuntime({ responses: { 冯老六: { outcome: 'silent', text: '' } } });
  assert.equal(runtime.calls.length, 0);
  void packetOf;
});
