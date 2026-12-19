/**
 * B｜世界依据分线测试：资料原文、pin、同书重读、真实 composeScene/地图/历史/人生、
 * writer 有限本地事实、逐人 lives 与 carry 有据继承。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { inspectSource, loadScene } from '../dist/application/continuity-material.js';
import { nextRequests } from '../dist/application/series-beat.js';
import { evolveHistory } from '../dist/domain/series-history.js';
import { findRoute } from '../dist/domain/series-map.js';

const sha = text => 'sha256:' + createHash('sha256').update(text).digest('hex');

function take(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}

function refusal(result, code) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  if (code !== undefined) assert.equal(result.code, code, JSON.stringify(result));
  return result.code;
}

/** 任务附件 编号场景.json 的完整同形试件（每次全新）。 */
function baseSource() {
  return {
    format: 1,
    atlas: {
      places: ['X', 'Y', 'Z'],
      roads: [
        { id: 'R1', from: 'X', to: 'Y', days: 2, open: 0, close: 120000 },
        { id: 'R2', from: 'Y', to: 'Z', days: 1, open: 0, close: 120000 },
        { id: 'R3', from: 'X', to: 'Z', days: 8, open: 0, close: 120000 },
      ],
    },
    past: {
      through: 108000,
      initial: { cycles: 0, openings: 0 },
      rules: [
        { id: 'R_BASE', key: 'cycles', delta: 1, first: 360, last: 108000, every: 360, place: 'Z', text: 'CYCLE' },
        { id: 'R_GAIN', key: 'openings', delta: 1, first: 360, last: 108000, every: 360, place: 'Z', text: 'GAIN', when: { key: 'cycles', min: 297 } },
      ],
      facts: [
        { id: 'E1', at: 107996, place: 'X', text: 'PRIVATE_PUBLIC_FRAGMENT EXTRA', readerAt: null },
        { id: 'E2', at: 107999, place: 'Z', text: 'READER_ONLY', readerAt: 108000 },
        { id: 'E3', at: 108001, place: 'Z', text: 'FUTURE', readerAt: null },
        { id: 'E4', at: 108000, place: 'Z', text: 'LOCAL_VISIBLE_02', readerAt: null },
      ],
      notices: [
        { id: 'N1', fact: 'E1', holder: 'P01', to: 'Z', depart: 107996, received: 108000, fragment: 'PUBLIC_FRAGMENT' },
      ],
    },
    cast: [
      {
        id: 'P01', born: 99000, stays: [{ place: 'Z', start: 99000, end: 108010 }],
        details: [
          { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
          { id: 'P01-G', at: 108002, kind: 'plan', text: 'NOT_YET_P01' },
        ],
      },
      {
        id: 'P02', born: 99000, stays: [{ place: 'Z', start: 99000, end: 108010 }],
        details: [
          { id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' },
          { id: 'P02-G', at: 108002, kind: 'plan', text: 'NOT_YET_P02' },
        ],
      },
      {
        id: 'P03', born: 99000, stays: [{ place: 'Z', start: 99000, end: 108010 }],
        details: [
          { id: 'P03-F', at: 107920, kind: 'feeling', text: 'OWN_P03' },
          { id: 'P03-G', at: 108002, kind: 'plan', text: 'NOT_YET_P03' },
        ],
      },
    ],
    author: {
      protagonist: 'P01',
      locked: ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES'],
      delegated: ['RANK'],
      reserved: ['QUESTION_HEIR'],
    },
    exchange: {
      through: 108000,
      place: 'Z',
      people: ['P01', 'P02', 'P03'],
      reach: [
        { from: 'P01', to: 'P02', sight: true, hearing: 'clear' },
        { from: 'P01', to: 'P03', sight: false, hearing: 'partial' },
      ],
    },
  };
}

function pins(raw) {
  const source = JSON.parse(raw);
  const author = source.author;
  return {
    world: sha(raw),
    anchors: sha(JSON.stringify({
      protagonist: author.protagonist,
      locked: author.locked,
      delegated: author.delegated,
      reserved: author.reserved,
    })),
  };
}

/** 上一章（当前选定稿）原文：每个被 carry 的片段都只出现一次。 */
const CHAPTER_TEXT = '雨声压着长街。\n\n「船到岸了，桥头有人喊。」\n\n她答：「我答应过，会等到天亮。」\n\n他推开门，只看见灯影晃动。\n';

function offsetOf(fragment) {
  const index = CHAPTER_TEXT.indexOf(fragment);
  assert.ok(index >= 0, fragment);
  assert.equal(CHAPTER_TEXT.indexOf(fragment, index + 1), -1, '试件片段应唯一：' + fragment);
  return index;
}

function makeSelected(raw, opts = {}) {
  const pin = pins(raw);
  const text = opts.text ?? CHAPTER_TEXT;
  const edition = {
    workspace: 'W-TEST', book: 'B-TEST', line: 'L-TEST', version: 'V-2',
    world: pin.world, anchors: pin.anchors,
    ...(opts.edition ?? {}),
  };
  const order = opts.order ?? 2;
  return {
    generation: opts.generation ?? 1,
    chapter: {
      edition,
      order,
      parent: order === 1 ? null : 'V-1',
      title: '第二章 雨夜',
      text,
      revision: opts.revision ?? sha(text),
      draft: 'DRAFT-2',
      review: 'REVIEW-2',
      card: 'CARD-2',
    },
  };
}

function makeBook(raw, opts = {}) {
  return {
    selected: opts.selected ?? makeSelected(raw, opts),
    pin: Object.hasOwn(opts, 'pin') ? opts.pin : pins(raw),
    carry: Object.hasOwn(opts, 'carry') ? opts.carry : [],
  };
}

/** MaterialPort 替身：read 可给字符串或 (第几次 read)=>字符串|undefined；hash 为真 sha256。 */
function material(readValue) {
  const counts = { read: 0, hash: 0 };
  const port = {
    read: async () => {
      counts.read += 1;
      return typeof readValue === 'function' ? readValue(counts.read) : readValue;
    },
    hash: text => {
      counts.hash += 1;
      return sha(text);
    },
  };
  return { port, counts };
}

function countingVerify(...results) {
  const state = { calls: 0 };
  const verify = async () => {
    state.calls += 1;
    if (results.length === 0) return true;
    const value = results[Math.min(state.calls - 1, results.length - 1)];
    if (value instanceof Error) throw value;
    return value;
  };
  return { verify, state };
}

function mutated(mutate) {
  const source = baseSource();
  mutate(source);
  return JSON.stringify(source);
}

test('B-01 无资料：pin=null 立即返回 null，零读取零 hash 零核活；inspectSource 无资料报 missing', async () => {
  let reads = 0;
  let hashes = 0;
  let verifies = 0;
  const port = {
    read: async () => {
      reads += 1;
      throw new Error('pin=null 时绝不能 read');
    },
    hash: text => {
      hashes += 1;
      return sha(text);
    },
  };
  const result = await loadScene(
    port,
    { selected: undefined, pin: null, carry: [] },
    async () => {
      verifies += 1;
      return true;
    },
  );
  assert.deepEqual(result, { ok: true, value: null });
  assert.equal(reads, 0);
  assert.equal(hashes, 0);
  assert.equal(verifies, 0);

  const absent = material(undefined);
  assert.equal(refusal(await inspectSource(absent.port)), 'missing');
  assert.equal(absent.counts.read, 1);
  assert.equal(absent.counts.hash, 0);
});

test('B-02 inspectSource：原始串 hash 为 world，固定键序锚点 hash；只返回主角与固定部分', async () => {
  const raw = JSON.stringify(baseSource());
  const { port, counts } = material(raw);
  const out = take(await inspectSource(port));
  assert.equal(counts.read, 1);
  assert.deepEqual(Object.keys(out).sort(), ['locked', 'pin', 'protagonist']);
  assert.deepEqual(Object.keys(out.pin).sort(), ['anchors', 'world']);
  assert.equal(out.protagonist, 'P01');
  assert.deepEqual(out.locked, ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES']);
  assert.equal(out.pin.world, sha(raw));
  const author = JSON.parse(raw).author;
  assert.equal(
    out.pin.anchors,
    sha(JSON.stringify({
      protagonist: author.protagonist,
      locked: author.locked,
      delegated: author.delegated,
      reserved: author.reserved,
    })),
  );
  // 键序必须固定，不是按字母序拼出来的。
  assert.notEqual(
    out.pin.anchors,
    sha(JSON.stringify({
      delegated: author.delegated,
      locked: author.locked,
      protagonist: author.protagonist,
      reserved: author.reserved,
    })),
  );
  // 不读出私料：返回值里没有私念、事实原文、读者披露或保留问题答案。
  const outward = JSON.stringify(out);
  assert.doesNotMatch(outward, /OWN_P0|PRIVATE_PUBLIC_FRAGMENT|READER_ONLY|LOCAL_VISIBLE_02|QUESTION_HEIR|CYCLE|GAIN/);
  // 锁定项顺序原样保留；调换顺序会改锚点。
  const swapped = baseSource();
  swapped.author.locked = [...swapped.author.locked].reverse();
  const swappedOut = take(await inspectSource(material(JSON.stringify(swapped)).port));
  assert.equal(swappedOut.pin.world, sha(JSON.stringify(swapped)));
  assert.notEqual(swappedOut.pin.anchors, out.pin.anchors);
  assert.deepEqual(swappedOut.locked, [...swapped.author.locked]);
});

test('B-03 300 周期：真实演化后 writer 只拿最近 8 条本地截止前事实，正序、partial 真、无内部编号', async () => {
  const raw = JSON.stringify(baseSource());
  const book = makeBook(raw);
  const { port, counts } = material(raw);
  const verifier = countingVerify();
  const scene = take(await loadScene(port, book, verifier.verify));
  assert.ok(scene !== null);
  assert.deepEqual(Object.keys(scene).sort(), ['lives', 'request', 'writer']);
  assert.equal(counts.read, 2);
  assert.equal(verifier.state.calls, 4);
  assert.equal(counts.hash >= 6, true);

  // 用原 evolveHistory 独立核对 300 周期与本地事实全集。
  const source = JSON.parse(raw);
  const edition = book.selected.chapter.edition;
  const history = take(evolveHistory(
    { ...source.atlas, edition: { ...edition } },
    { ...source.past, edition: { ...edition } },
    findRoute,
  ));
  assert.equal(history.balances.cycles, 300);
  assert.equal(history.balances.openings, 3);
  assert.equal(history.facts.length, 306);
  const local = history.facts.filter(fact => fact.place === 'Z' && fact.at <= 108000);
  assert.equal(local.length, 305);

  assert.deepEqual(scene.writer.local, local.slice(-8).map(fact => ({ at: fact.at, text: fact.text })));
  assert.deepEqual(
    scene.writer.local.map(item => item.at),
    [107280, 107280, 107640, 107640, 107999, 108000, 108000, 108000],
  );
  assert.deepEqual(
    scene.writer.local.map(item => item.text),
    ['CYCLE', 'GAIN', 'CYCLE', 'GAIN', 'READER_ONLY', 'LOCAL_VISIBLE_02', 'CYCLE', 'GAIN'],
  );
  assert.equal(scene.writer.partial, true);
  assert.deepEqual(Object.keys(scene.writer).sort(), ['delegated', 'local', 'locked', 'partial', 'protagonist', 'reserved']);
  for (const item of scene.writer.local) assert.deepEqual(Object.keys(item).sort(), ['at', 'text']);

  // 无内部编号/地点/readerAt/历史全集/未来/私念/读者披露注记。
  const writerJson = JSON.stringify(scene.writer);
  assert.doesNotMatch(writerJson, /FUTURE|NOT_YET_P0|OWN_P0|PRIVATE_PUBLIC_FRAGMENT|R_BASE|R_GAIN|"E1"|"E2"|"E3"|"E4"|readerAt|"place"/);
  assert.ok(!writerJson.includes('E2'));
  assert.ok(!('reader' in scene));

  // 场内人顺序、独立 lives 与逐人实际经历。
  assert.deepEqual(scene.lives.map(life => life.holder), ['P01', 'P02', 'P03']);
  assert.deepEqual(scene.lives[0].entries, [
    { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
    { id: 'N1', at: 108000, kind: 'told', text: 'PUBLIC_FRAGMENT' },
  ]);
  assert.deepEqual(scene.lives[1].entries, [{ id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' }]);
  assert.deepEqual(scene.lives[2].entries, [{ id: 'P03-F', at: 107920, kind: 'feeling', text: 'OWN_P03' }]);

  // 注入的 edition 只来自本次已核书位；request 无旧候选/选票/投递；不夹带文件内书号。
  assert.deepEqual(scene.request.atlas.edition, edition);
  assert.deepEqual(scene.request.past.edition, edition);
  assert.deepEqual(scene.request.author.edition, edition);
  assert.deepEqual(scene.request.exchange.edition, edition);
  assert.deepEqual(scene.request.exchange.candidates, []);
  assert.deepEqual(scene.request.exchange.chosen, []);
  assert.deepEqual(scene.request.exchange.deliveries, []);
  assert.deepEqual(scene.request.past.facts, source.past.facts);
  assert.deepEqual(scene.request.cast, source.cast);
});

test('B-04 三人同物不同实收：同一事实，P01 收全片段、P02 未收、P03 只收片段；互不串人', async () => {
  const source = baseSource();
  source.past.notices = [
    { id: 'N1', fact: 'E1', holder: 'P01', to: 'Z', depart: 107996, received: 108000, fragment: 'PUBLIC_FRAGMENT' },
    { id: 'N2', fact: 'E1', holder: 'P02', to: 'Z', depart: 107999, received: null, fragment: 'EXTRA' },
    { id: 'N3', fact: 'E1', holder: 'P03', to: 'Z', depart: 107996, received: 108000, fragment: 'FRAGMENT' },
  ];
  const raw = JSON.stringify(source);
  const scene = take(await loadScene(material(raw).port, makeBook(raw), async () => true));
  assert.deepEqual(scene.lives[0].entries, [
    { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
    { id: 'N1', at: 108000, kind: 'told', text: 'PUBLIC_FRAGMENT' },
  ]);
  assert.deepEqual(scene.lives[1].entries, [{ id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' }]);
  assert.deepEqual(scene.lives[2].entries, [
    { id: 'P03-F', at: 107920, kind: 'feeling', text: 'OWN_P03' },
    { id: 'N3', at: 108000, kind: 'told', text: 'FRAGMENT' },
  ]);
  // 同一件公共事实在历史输入里只有一份；收没收到、收到多少只在各人 lives。
  assert.equal(scene.request.past.notices.length, 3);
  assert.equal(scene.request.past.facts.filter(fact => fact.id === 'E1').length, 1);
  // 告知片段不进公共事实/主笔本地事实，也不冒充全知。
  const writerJson = JSON.stringify(scene.writer);
  assert.ok(!writerJson.includes('PUBLIC_FRAGMENT'));
  assert.ok(!writerJson.includes('FRAGMENT'));
  assert.ok(!writerJson.includes('EXTRA'));
  assert.equal(scene.request.past.facts.filter(fact => fact.text === 'PUBLIC_FRAGMENT').length, 0);
  assert.equal(scene.request.past.facts.length, 4);
});

test('B-05 断路或晚到：到不了就不冒充收到；未到却硬称收到一律 conflict', async () => {
  const cut = baseSource();
  cut.atlas.roads = cut.atlas.roads.filter(road => road.id === 'R1');
  cut.past.notices[0].received = null;
  const rawCut = JSON.stringify(cut);
  const cutScene = take(await loadScene(material(rawCut).port, makeBook(rawCut), async () => true));
  assert.deepEqual(cutScene.lives[0].entries, [{ id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' }]);
  assert.ok(!JSON.stringify(cutScene.lives).includes('PUBLIC_FRAGMENT'));

  // 只有 X→Z 的 8 日路：107996 + 8 = 108004 晚于截止，不提前算到。
  const late = baseSource();
  late.atlas.roads = late.atlas.roads.filter(road => road.id === 'R3');
  late.past.notices[0].received = null;
  const rawLate = JSON.stringify(late);
  const lateScene = take(await loadScene(material(rawLate).port, makeBook(rawLate), async () => true));
  assert.deepEqual(lateScene.lives[0].entries, [{ id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' }]);

  // 路被切断或缺席，却仍声称截止内收到：拒绝，不默默当成收到。
  const fakeCut = baseSource();
  fakeCut.atlas.roads = fakeCut.atlas.roads.filter(road => road.id === 'R1');
  assert.equal(refusal(await inspectSource(material(JSON.stringify(fakeCut)).port)), 'conflict');
  assert.equal(
    refusal(await loadScene(material(JSON.stringify(fakeCut)).port, makeBook(JSON.stringify(fakeCut)), async () => true)),
    'conflict',
  );
  const fakeLate = baseSource();
  fakeLate.atlas.roads = fakeLate.atlas.roads.filter(road => road.id === 'R3');
  assert.equal(refusal(await inspectSource(material(JSON.stringify(fakeLate)).port)), 'conflict');
});

test('B-06 主角不在首位（也可不在场）：按 author 认主角，lives 严格按场内人顺序', async () => {
  const source = baseSource();
  source.author = {
    protagonist: 'P03',
    locked: ['LOCAL', 'STEWARD'],
    delegated: ['RANK', 'ROUTE'],
    reserved: ['WHO_HOLDS_THE_KEY'],
  };
  source.exchange.people = ['P02', 'P01', 'P03'];
  const raw = JSON.stringify(source);
  const scene = take(await loadScene(material(raw).port, makeBook(raw), async () => true));
  assert.equal(scene.writer.protagonist, 'P03');
  assert.deepEqual(scene.writer.locked, ['LOCAL', 'STEWARD']);
  assert.deepEqual(scene.writer.delegated, ['RANK', 'ROUTE']);
  assert.deepEqual(scene.writer.reserved, ['WHO_HOLDS_THE_KEY']);
  assert.deepEqual(scene.lives.map(life => life.holder), ['P02', 'P01', 'P03']);
  assert.equal(scene.request.author.protagonist, 'P03');
  assert.equal(scene.request.exchange.people[0], 'P02');

  // 主角可以不在本场：仍在 cast 唯一存在，但 lives 只给场内人。
  const absent = baseSource();
  absent.author = { protagonist: 'P03', locked: ['Z'], delegated: [], reserved: [] };
  absent.exchange.people = ['P01', 'P02'];
  absent.exchange.reach = absent.exchange.reach.filter(row =>
    absent.exchange.people.includes(row.from) && absent.exchange.people.includes(row.to));
  const rawAbsent = JSON.stringify(absent);
  const absentScene = take(await loadScene(material(rawAbsent).port, makeBook(rawAbsent), async () => true));
  assert.equal(absentScene.writer.protagonist, 'P03');
  assert.deepEqual(absentScene.lives.map(life => life.holder), ['P01', 'P02']);
  assert.ok(!absentScene.lives.some(life => life.holder === 'P03'));
});

test('B-07 合理变化与未知分开：新修订的新截止前事实进入，截止后仍未知；不拿旧版当新', async () => {
  const early = baseSource();
  early.past.facts.push({ id: 'E5', at: 108361, place: 'Z', text: 'STILL_UNKNOWN', readerAt: null });
  const rawEarly = JSON.stringify(early);
  const earlyScene = take(await loadScene(material(rawEarly).port, makeBook(rawEarly), async () => true));
  assert.ok(!JSON.stringify(earlyScene.writer).includes('FUTURE'));
  assert.ok(!JSON.stringify(earlyScene.writer).includes('STILL_UNKNOWN'));
  assert.ok(!JSON.stringify(earlyScene.lives).includes('NOT_YET_P01'));
  assert.ok(!JSON.stringify(earlyScene.lives).includes('STILL_UNKNOWN'));

  // 同一作品换到新修订：换了 pin 的新资料按新截止 108360 演化；旧未来已发生。
  const late = baseSource();
  late.past.through = 108360;
  late.exchange.through = 108360;
  for (const rule of late.past.rules) rule.last = 108360;
  late.past.facts.push({ id: 'E5', at: 108361, place: 'Z', text: 'STILL_UNKNOWN', readerAt: null });
  for (const person of late.cast) {
    person.stays[0].end = 108400;
  }
  const rawLate = JSON.stringify(late);
  const lateBook = makeBook(rawLate);
  const lateScene = take(await loadScene(material(rawLate).port, lateBook, async () => true));
  assert.notEqual(lateBook.pin.world, pins(rawEarly).world);

  const source = JSON.parse(rawLate);
  const edition = lateBook.selected.chapter.edition;
  const history = take(evolveHistory(
    { ...source.atlas, edition: { ...edition } },
    { ...source.past, edition: { ...edition } },
    findRoute,
  ));
  const local = history.facts.filter(fact => fact.place === 'Z' && fact.at <= 108360);
  assert.deepEqual(lateScene.writer.local, local.slice(-8).map(fact => ({ at: fact.at, text: fact.text })));
  assert.ok(lateScene.writer.local.some(item => item.text === 'FUTURE' && item.at === 108001));
  assert.ok(lateScene.writer.local.some(item => item.at === 108360 && item.text === 'CYCLE'));
  assert.ok(lateScene.writer.local.some(item => item.at === 108360 && item.text === 'GAIN'));
  assert.ok(lateScene.lives[0].entries.some(entry => entry.kind === 'plan' && entry.text === 'NOT_YET_P01' && entry.at === 108002));
  assert.ok(!JSON.stringify(lateScene.writer).includes('STILL_UNKNOWN'));
  assert.ok(!JSON.stringify(lateScene.lives).includes('STILL_UNKNOWN'));
  assert.ok(lateScene.writer.local.every(item => item.at <= 108360));
  assert.equal(lateScene.writer.partial, true);
});

test('B-08 未来：未来事实/细节/未到通知不进 writer 与 lives，读者披露不混进主笔', async () => {
  const source = baseSource();
  source.past.notices.push({
    id: 'N_FUTURE', fact: 'E3', holder: 'P02', to: 'Z', depart: 108010, received: 108020, fragment: 'FUTURE',
  });
  const raw = JSON.stringify(source);
  const scene = take(await loadScene(material(raw).port, makeBook(raw), async () => true));
  const writerJson = JSON.stringify(scene.writer);
  const livesJson = JSON.stringify(scene.lives);
  assert.ok(!writerJson.includes('FUTURE'));
  assert.ok(!livesJson.includes('FUTURE'));
  assert.ok(!livesJson.includes('NOT_YET_P0'));
  assert.ok(scene.writer.local.every(item => item.at <= 108000));
  for (const life of scene.lives) {
    for (const entry of life.entries) assert.ok(entry.at <= 108000, JSON.stringify(entry));
  }
  // E2 是本地且已到读者披露时的公共事实（旧契约 writer.local 本就含本地共同事件）；
  // 但 reader 对照数组从不作为输出出现。
  assert.ok(!('reader' in scene));
  assert.ok(!('reader' in scene.writer));
  assert.deepEqual(Object.keys(scene.writer).sort(), ['delegated', 'local', 'locked', 'partial', 'protagonist', 'reserved']);
});

test('B-09 保留决定：locked/delegated/reserved 原样分开，reserved 只是问题名；答案字段一律拒绝', async () => {
  const source = baseSource();
  source.author.delegated = ['RANK', 'TRAVEL_TIME'];
  source.author.reserved = ['QUESTION_HEIR', 'WHO_OPENED_THE_GATE'];
  const raw = JSON.stringify(source);
  const scene = take(await loadScene(material(raw).port, makeBook(raw), async () => true));
  assert.deepEqual(scene.writer.locked, ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES']);
  assert.deepEqual(scene.writer.delegated, ['RANK', 'TRAVEL_TIME']);
  assert.deepEqual(scene.writer.reserved, ['QUESTION_HEIR', 'WHO_OPENED_THE_GATE']);
  const writerJson = JSON.stringify(scene.writer);
  for (const name of source.author.reserved) assert.ok(writerJson.includes(JSON.stringify(name)));
  // 只是问题名：writer 里没有替它写好的答案，也没有混进主笔事实或角色私料。
  assert.doesNotMatch(writerJson, /answer|答案|heir_is|gate_opened_by|OWN_P0/i);
  assert.ok(!JSON.stringify(scene.lives).includes('WHO_OPENED_THE_GATE'));
  assert.ok(!JSON.stringify(scene.request.past.facts).includes('QUESTION_HEIR'));

  const withAnswer = baseSource();
  withAnswer.author.answers = ['YES'];
  const answerRaw = JSON.stringify(withAnswer);
  assert.equal(refusal(await inspectSource(material(answerRaw).port)), 'invalid');
  assert.equal(refusal(await loadScene(material(answerRaw).port, makeBook(answerRaw), async () => true)), 'invalid');

  const dupTag = baseSource();
  dupTag.author.delegated = ['RANK', 'LOCAL'];
  const dupRaw = JSON.stringify(dupTag);
  assert.equal(refusal(await inspectSource(material(dupRaw).port)), 'conflict');
});

test('B-10 同版换内容：同一 edition、原文变了 → stale，不自动重绑；inspectSource 会给出不同 pin', async () => {
  const first = baseSource();
  const rawA = JSON.stringify(first);
  const book = makeBook(rawA);
  const changed = baseSource();
  changed.past.facts[0].text = 'PRIVATE_PUBLIC_FRAGMENT EXTRA CHANGED';
  const rawB = JSON.stringify(changed);
  assert.notEqual(rawA, rawB);
  const { port, counts } = material(rawB);
  const verifier = countingVerify();
  assert.equal(refusal(await loadScene(port, book, verifier.verify)), 'stale');
  assert.equal(counts.read, 1);
  assert.equal(verifier.state.calls, 1);

  // 只多一个结尾换行也是另一份原文，hash 不同即拒绝。
  const newlinePort = material(rawA + '\n');
  assert.equal(refusal(await loadScene(newlinePort.port, book, async () => true)), 'stale');

  const inspected = take(await inspectSource(material(rawB).port));
  assert.notEqual(inspected.pin.world, book.pin.world);
  // 旧 pin 不会成为新书的 pin；原书 pin 原样未动。
  assert.equal(book.pin.world, sha(rawA));
  assert.deepEqual(book.pin, pins(rawA));
});

test('B-11 同文换版：world/anchors 与 pin 不相等 → stale 且不读资料；仅章版号变（world/anchors 同）仍可', async () => {
  const raw = JSON.stringify(baseSource());
  const pin = pins(raw);
  const cases = [
    { selected: makeSelected(raw, { edition: { world: sha('other-world') } }), pin },
    { selected: makeSelected(raw, { edition: { anchors: sha('other-anchors') } }), pin },
    { selected: makeSelected(raw), pin: { world: sha('other-world'), anchors: pin.anchors } },
    { selected: makeSelected(raw), pin: { world: pin.world, anchors: sha('other-anchors') } },
  ];
  for (const item of cases) {
    const { port, counts } = material(raw);
    const verifier = countingVerify();
    assert.equal(
      refusal(await loadScene(port, { selected: item.selected, pin: item.pin, carry: [] }, verifier.verify)),
      'stale',
    );
    assert.equal(counts.read, 0);
    assert.equal(verifier.state.calls, 0);
  }
  // 换章时 version 本来就会变；认世界的仍是 world/anchors 两项，同一 pin 下仍读到同一份资料。
  const nextVersion = makeBook(raw, { edition: { version: 'V-3' } });
  const scene = take(await loadScene(material(raw).port, nextVersion, async () => true));
  assert.equal(scene.request.atlas.edition.version, 'V-3');
  assert.equal(scene.writer.protagonist, 'P01');
});

test('B-12 超量：1 MiB 恰好可用、+1 字节 limit；超 8 条/超 240 字符标 partial 并截断；标签超限 limit', async () => {
  const raw = JSON.stringify(baseSource());
  const pad = 1024 * 1024 - Buffer.byteLength(raw, 'utf8');
  assert.ok(pad > 0);
  const atLimit = raw + ' '.repeat(pad);
  assert.equal(Buffer.byteLength(atLimit, 'utf8'), 1024 * 1024);
  const atLimitScene = take(await loadScene(material(atLimit).port, makeBook(atLimit), async () => true));
  assert.equal(atLimitScene.writer.local.length, 8);
  take(await inspectSource(material(atLimit).port));
  const over = atLimit + ' ';
  assert.equal(Buffer.byteLength(over, 'utf8'), 1024 * 1024 + 1);
  assert.equal(refusal(await loadScene(material(over).port, makeBook(over), async () => true)), 'limit');
  assert.equal(refusal(await inspectSource(material(over).port)), 'limit');
  // 超预算绝不截断再解析：塞满非 JSON 的 1 MiB+ 文本仍是 limit 而不是 invalid。
  assert.equal(refusal(await inspectSource(material('x'.repeat(1024 * 1024 + 1)).port)), 'limit');

  // 本地事实原文过长：截到 ≤240（留省略号）且 partial 真。
  const longSource = baseSource();
  const longText = '长'.repeat(300);
  longSource.past.facts.find(fact => fact.id === 'E4').text = longText;
  const longRaw = JSON.stringify(longSource);
  const longScene = take(await loadScene(material(longRaw).port, makeBook(longRaw), async () => true));
  assert.equal(longScene.writer.partial, true);
  assert.ok(longScene.writer.local.every(item => item.text.length <= 240));
  const clamped = longScene.writer.local.find(item => item.text.startsWith('长'));
  assert.ok(clamped !== undefined);
  assert.equal(clamped.text.length, 240);
  assert.equal(clamped.text, '长'.repeat(239) + '…');

  // 代理对边界不被劈开：≤240 且不含孤立代理项。
  const emojiSource = baseSource();
  emojiSource.past.facts.find(fact => fact.id === 'E4').text = '甲'.repeat(238) + '😀' + '乙'.repeat(60);
  const emojiRaw = JSON.stringify(emojiSource);
  const emojiScene = take(await loadScene(material(emojiRaw).port, makeBook(emojiRaw), async () => true));
  const emojiClamped = emojiScene.writer.local.find(item => item.text.startsWith('甲'));
  assert.ok(emojiClamped !== undefined);
  assert.ok(emojiClamped.text.length <= 240);
  assert.equal(emojiClamped.text, '甲'.repeat(238) + '…');
  assert.equal(emojiClamped.text.isWellFormed(), true);

  // 超量标签 / 超量在场人：limit。
  const manyTags = baseSource();
  manyTags.author.locked = Array.from({ length: 65 }, (_, index) => `T${index}`);
  assert.equal(refusal(await inspectSource(material(JSON.stringify(manyTags)).port)), 'limit');
  const manyPeople = baseSource();
  for (let index = 4; index <= 9; index += 1) {
    manyPeople.cast.push({
      id: `P0${index}`, born: 99000, stays: [{ place: 'Z', start: 99000, end: 108010 }], details: [],
    });
    manyPeople.exchange.people.push(`P0${index}`);
  }
  assert.equal(refusal(await inspectSource(material(JSON.stringify(manyPeople)).port)), 'limit');
});

test('B-13 下章仅本人继承：carry 只并入 holder 的 lives，保留说/听/半听/做/见之别，不进公共事实或主笔', async () => {
  const source = baseSource();
  source.exchange.people = ['P01', 'P02'];
  source.exchange.reach = source.exchange.reach.filter(row =>
    source.exchange.people.includes(row.from) && source.exchange.people.includes(row.to));
  const raw = JSON.stringify(source);
  const carry = [
    { holder: 'P02', kind: 'heard', fragment: '船到岸了', offset: offsetOf('船到岸了'), recognizedFrom: 'P01' },
    { holder: 'P02', kind: 'half_heard', fragment: '等到天亮', offset: offsetOf('等到天亮') },
    { holder: 'P02', kind: 'said', fragment: '我答应过', offset: offsetOf('我答应过') },
    { holder: 'P02', kind: 'did', fragment: '推开门', offset: offsetOf('推开门') },
    { holder: 'P02', kind: 'saw', fragment: '灯影晃动', offset: offsetOf('灯影晃动'), recognizedFrom: 'P03' },
    // 不在场的人不投：P03 不在本场 people。
    { holder: 'P03', kind: 'heard', fragment: '雨声压着长街', offset: offsetOf('雨声压着长街') },
  ];
  const book = makeBook(raw, { carry });
  const scene = take(await loadScene(material(raw).port, book, async () => true));
  assert.deepEqual(scene.lives.map(life => life.holder), ['P01', 'P02']);

  // 只有 P02 收到自己的那几条；P01 的既有经历完全不变；不在场的 P03 一条也不投。
  assert.deepEqual(scene.lives[0].entries, [
    { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
    { id: 'N1', at: 108000, kind: 'told', text: 'PUBLIC_FRAGMENT' },
  ]);
  assert.deepEqual(scene.lives[1].entries, [
    { id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' },
    { id: 'carry-0000', at: 108000, kind: 'told', text: '船到岸了' },
    { id: 'carry-0001', at: 108000, kind: 'told', text: '等到天亮' },
    { id: 'carry-0002', at: 108000, kind: 'private', text: '我答应过' },
    { id: 'carry-0003', at: 108000, kind: 'witness', text: '推开门' },
    { id: 'carry-0004', at: 108000, kind: 'witness', text: '灯影晃动' },
  ]);
  assert.ok(!JSON.stringify(scene.lives[0].entries).includes('carry-'));
  assert.ok(!JSON.stringify(scene.lives).includes('雨声压着长街'));
  // 没扩大认源：entry 原文就是片段，未把 recognizedFrom 编进正文。
  assert.ok(!JSON.stringify(scene.lives[1].entries).includes('P01'));
  assert.ok(!JSON.stringify(scene.lives[1].entries).includes('P03'));

  // carry 不写进公共事实、writer，也不冒充当前已投递的 perceived。
  assert.deepEqual(scene.request.past.facts, source.past.facts);
  assert.deepEqual(scene.request.exchange.deliveries, []);
  const writerJson = JSON.stringify(scene.writer);
  for (const fragment of ['船到岸了', '等到天亮', '我答应过', '推开门', '灯影晃动', '雨声压着长街']) {
    assert.ok(!writerJson.includes(fragment), fragment);
  }

  // 交给 C 的 lives 能直接过真实 nextRequests：只进 memories（保持渠道），不成为 atCut 心情/打算。
  const packed = take(nextRequests(scene.request.exchange, scene.lives));
  const p02 = packed.find(row => row.actor === 'P02');
  const p01 = packed.find(row => row.actor === 'P01');
  assert.ok(p02 !== undefined && p01 !== undefined);
  assert.deepEqual(p02.packet.memories.map(item => ({ text: item.text, channel: item.channel })), [
    { text: '船到岸了', channel: 'told' },
    { text: '等到天亮', channel: 'told' },
    { text: '我答应过', channel: 'unknown' },
    { text: '推开门', channel: 'witnessed' },
    { text: '灯影晃动', channel: 'witnessed' },
  ]);
  assert.deepEqual(p02.packet.perceived, []);
  assert.deepEqual(p02.packet.situation.atCut?.items ?? [], ['早先心情：OWN_P02']);
  for (const fragment of ['船到岸了', '等到天亮', '我答应过', '推开门', '灯影晃动']) {
    assert.ok(!p02.packet.situation.atCut.items.join('').includes(fragment));
  }
  assert.ok(!p01.prompt.includes('船到岸了'));
  assert.ok(!p01.prompt.includes('灯影晃动'));
  assert.ok(p02.prompt.includes('船到岸了'));
  assert.ok(p02.prompt.includes('灯影晃动'));
  assert.ok(!p01.prompt.includes('carry-0000'));
});

test('B-14 无来路不猜：坏锚、坏 holder、坏认源、额外字段、超量 carry 全部拒绝；多处引句按显式 offset 认', async () => {
  const raw = JSON.stringify(baseSource());
  const base = {
    holder: 'P02', kind: 'heard', fragment: '船到岸了', offset: offsetOf('船到岸了'),
  };
  const cases = [
    ['错位 offset', { ...base, offset: base.offset + 1 }, 'stale'],
    ['片段不在选定原文', { ...base, fragment: '不存在的句子' }, 'stale'],
    ['负 offset', { ...base, offset: -1 }, 'invalid'],
    ['小数 offset', { ...base, offset: 1.5 }, 'invalid'],
    ['字符串 offset', { ...base, offset: '0' }, 'invalid'],
    ['holder 不在 cast', { ...base, holder: 'P99' }, 'scope'],
    ['半听硬认源', { ...base, kind: 'half_heard', recognizedFrom: 'P01' }, 'invalid'],
    ['认源是本人', { ...base, recognizedFrom: 'P02' }, 'conflict'],
    ['认源不在 cast', { ...base, recognizedFrom: 'P99' }, 'scope'],
    ['自做也认源', { ...base, kind: 'did', recognizedFrom: 'P01' }, 'invalid'],
    ['额外字段', { ...base, basis: '编的' }, 'invalid'],
    ['纯空白片段', { ...base, fragment: '   ' }, 'invalid'],
    ['片段超长', { ...base, fragment: 'a'.repeat(2001), offset: 0 }, 'limit'],
  ];
  for (const [label, row, expected] of cases) {
    const book = makeBook(raw, { carry: [row] });
    const code = refusal(await loadScene(material(raw).port, book, async () => true));
    assert.equal(code, expected, label);
  }
  // 65 条 carry 超上限。
  const many = Array.from({ length: 65 }, () => ({ ...base }));
  assert.equal(
    refusal(await loadScene(material(raw).port, makeBook(raw, { carry: many }), async () => true)),
    'limit',
  );
  // carry 不是数组。
  assert.equal(
    refusal(await loadScene(material(raw).port, makeBook(raw, { carry: null }), async () => true)),
    'invalid',
  );

  // 同一句在原文出现两次：不自动取首处，显式 offset 指第二处才认，仍逐字命中。
  const repeated = '开头。灯影晃动。中间。灯影晃动。尾声。';
  const second = repeated.lastIndexOf('灯影晃动');
  assert.ok(second > 0);
  const row = { holder: 'P02', kind: 'saw', fragment: '灯影晃动', offset: second, recognizedFrom: 'P01' };
  const scene = take(await loadScene(
    material(raw).port,
    makeBook(raw, { text: repeated, carry: [row] }),
    async () => true,
  ));
  const p02 = scene.lives.find(life => life.holder === 'P02');
  assert.ok(p02.entries.some(entry => entry.kind === 'witness' && entry.text === '灯影晃动' && entry.at === 108000));
  // 指到第一处的 offset 也照样成立（offset 本身有锚就行）。
  const firstScene = take(await loadScene(
    material(raw).port,
    makeBook(raw, { text: repeated, carry: [{ ...row, offset: repeated.indexOf('灯影晃动') }] }),
    async () => true,
  ));
  assert.ok(firstScene.lives.find(life => life.holder === 'P02').entries.some(entry => entry.text === '灯影晃动'));
});

test('B-15 verify 核活与交付前来源重比：失效、抛错、等待中变源/消失都拒绝且不交付', async () => {
  const raw = JSON.stringify(baseSource());

  // 一开始就失效：不读资料。
  {
    const { port, counts } = material(raw);
    assert.equal(refusal(await loadScene(port, makeBook(raw), async () => false)), 'stale');
    assert.equal(counts.read, 0);
  }
  // 第二次核活失败（读过、尚未 compose）：stale。
  {
    const { port, counts } = material(raw);
    const verifier = countingVerify(true, false);
    assert.equal(refusal(await loadScene(port, makeBook(raw), verifier.verify)), 'stale');
    assert.equal(counts.read, 1);
    assert.equal(verifier.state.calls, 2);
  }
  // verify 抛错 / 非 true 都当失效。
  {
    assert.equal(refusal(await loadScene(material(raw).port, makeBook(raw), async () => { throw new Error('gone'); })), 'stale');
    assert.equal(refusal(await loadScene(material(raw).port, makeBook(raw), async () => 1)), 'stale');
  }
  // compose 后核活失败：stale（不进入交付前重读）。
  {
    const { port, counts } = material(raw);
    const verifier = countingVerify(true, true, true, false);
    assert.equal(refusal(await loadScene(port, makeBook(raw), verifier.verify)), 'stale');
    assert.equal(counts.read, 2);
    assert.equal(verifier.state.calls, 4);
  }
  // 等待期间资料被换：第一次读到原版，交付前重读变了 → stale。
  {
    const changed = baseSource();
    changed.past.facts[0].text = 'PRIVATE_PUBLIC_FRAGMENT EXTRA CHANGED';
    const rawB = JSON.stringify(changed);
    const { port, counts } = material(readCount => (readCount === 1 ? raw : rawB));
    const verifier = countingVerify();
    assert.equal(refusal(await loadScene(port, makeBook(raw), verifier.verify)), 'stale');
    assert.equal(counts.read, 2);
    assert.equal(verifier.state.calls, 3);
  }
  // 等待期间资料消失：missing。
  {
    const { port, counts } = material(readCount => (readCount === 1 ? raw : undefined));
    const verifier = countingVerify();
    assert.equal(refusal(await loadScene(port, makeBook(raw), verifier.verify)), 'missing');
    assert.equal(counts.read, 2);
    assert.equal(verifier.state.calls, 3);
  }
});

test('B-16 严格 JSON 形状：额外身份、嵌套伪候选、错形、越界、撞号一律拒绝', async () => {
  const cases = [
    ['顶层多 edition', s => { s.edition = { workspace: 'W' }; }, 'invalid'],
    ['顶层多 candidates', s => { s.candidates = []; }, 'invalid'],
    ['顶层多 chosen', s => { s.chosen = []; }, 'invalid'],
    ['顶层多 deliveries', s => { s.deliveries = []; }, 'invalid'],
    ['顶层多余键', s => { s.notes = 'x'; }, 'invalid'],
    ['format 非 1', s => { s.format = 2; }, 'invalid'],
    ['format 字符串', s => { s.format = '1'; }, 'invalid'],
    ['atlas 多 edition', s => { s.atlas.edition = { workspace: 'W' }; }, 'invalid'],
    ['past 多 edition', s => { s.past.edition = { workspace: 'W' }; }, 'invalid'],
    ['author 多 edition', s => { s.author.edition = { workspace: 'W' }; }, 'invalid'],
    ['exchange 多 edition', s => { s.exchange.edition = { workspace: 'W' }; }, 'invalid'],
    ['exchange 多 candidates', s => { s.exchange.candidates = []; }, 'invalid'],
    ['exchange 多 chosen', s => { s.exchange.chosen = []; }, 'invalid'],
    ['exchange 多 deliveries', s => { s.exchange.deliveries = []; }, 'invalid'],
    ['cast 人物多 edition', s => { s.cast[0].edition = { workspace: 'W' }; }, 'invalid'],
    ['reach 嵌套伪候选字段', s => { s.exchange.reach[0].candidateId = 'C1'; }, 'invalid'],
    ['atlas 多 places 重复', s => { s.atlas.places.push('X'); }, 'conflict'],
    ['道路端点不在 places', s => { s.atlas.roads[0].from = 'NOWHERE'; }, 'invalid'],
    ['道路 days=0', s => { s.atlas.roads[0].days = 0; }, 'invalid'],
    ['道路 open>close', s => { s.atlas.roads[0].open = 200000; }, 'invalid'],
    ['道路多余键', s => { s.atlas.roads[0].basis = 'x'; }, 'invalid'],
    ['规则重复 id', s => { s.past.rules[1].id = 'R_BASE'; }, 'conflict'],
    ['规则 when 多余键', s => { s.past.rules[1].when.extra = 1; }, 'invalid'],
    ['事实重复 id', s => { s.past.facts[1].id = 'E1'; }, 'conflict'],
    ['事实 readerAt 乱型', s => { s.past.facts[0].readerAt = 'x'; }, 'invalid'],
    ['通知重复 id', s => { s.past.notices.push({ ...s.past.notices[0] }); }, 'conflict'],
    ['initial 值非整数', s => { s.past.initial.cycles = '0'; }, 'invalid'],
    ['past.through 与 exchange.through 不等', s => { s.past.through = 108001; }, 'conflict'],
    ['cast 重复 id', s => { s.cast[1].id = 'P01'; }, 'conflict'],
    ['cast 重复细节 id', s => { s.cast[0].details[1].id = 'P01-F'; }, 'conflict'],
    ['细节 kind 未知', s => { s.cast[0].details[0].kind = 'secret'; }, 'invalid'],
    ['非 witness 带 fact', s => { s.cast[0].details[0].fact = 'E1'; }, 'invalid'],
    ['witness 无 fact', s => { s.cast[0].details[1].kind = 'witness'; }, 'invalid'],
    ['细节 text 纯空白', s => { s.cast[0].details[0].text = '   '; }, 'invalid'],
    ['stays 多余键', s => { s.cast[0].stays[0].reason = 'x'; }, 'invalid'],
    ['作者 protagonist 不在 cast', s => { s.author.protagonist = 'P99'; }, 'missing'],
    ['作者 locked 栏内重复', s => { s.author.locked = ['LOCAL', 'LOCAL']; }, 'invalid'],
    ['作者三栏交叉重复', s => { s.author.delegated = ['LOCAL']; }, 'conflict'],
    ['作者多 answers', s => { s.author.answers = ['YES']; }, 'invalid'],
    ['作者 locked 非数组', s => { s.author.locked = 'LOCAL'; }, 'invalid'],
    ['exchange.people 含非 cast', s => { s.exchange.people[0] = 'P99'; }, 'missing'],
    ['exchange.people 重复', s => { s.exchange.people = ['P01', 'P01', 'P02']; }, 'conflict'],
    ['exchange.people 空', s => { s.exchange.people = []; }, 'invalid'],
    ['exchange.place 乱型', s => { s.exchange.place = 7; }, 'invalid'],
    ['reach 未知人', s => { s.exchange.reach[0].from = 'P99'; }, 'scope'],
    ['reach from=to', s => { s.exchange.reach.push({ from: 'P01', to: 'P01', sight: true, hearing: 'clear' }); }, 'invalid'],
    ['reach 同向重复', s => {
      s.exchange.reach.push({ from: 'P01', to: 'P02', sight: false, hearing: 'none' });
    }, 'invalid'],
    ['reach hearing 未知', s => { s.exchange.reach[0].hearing = 'loud'; }, 'invalid'],
    ['reach sight 非布尔', s => { s.exchange.reach[0].sight = 1; }, 'invalid'],
  ];
  for (const [label, mutate, expected] of cases) {
    const raw = mutated(mutate);
    const inspectCode = refusal(await inspectSource(material(raw).port));
    assert.equal(inspectCode, expected, 'inspectSource: ' + label);
    if (typeof expected === 'string' && expected !== 'missing') {
      const book = makeBook(raw);
      const loadCode = refusal(await loadScene(material(raw).port, book, async () => true));
      assert.equal(loadCode, expected, 'loadScene: ' + label);
    }
  }
  // 不是 JSON 对象 / JSON 坏 / 缺顶层键。
  for (const [text, expected] of [
    ['[]', 'invalid'], ['null', 'invalid'], ['"x"', 'invalid'], ['{', 'invalid'],
    ['{}', 'invalid'], ['{"format":1}', 'invalid'],
  ]) {
    assert.equal(refusal(await inspectSource(material(text).port)), expected, text);
  }
});

test('B-17 inspectSource 校验原世界/人生规则：坏规则、坏人生、收早于到、地点不符都不签 pin', async () => {
  const cases = [
    ['规则 key 不在 initial', s => { s.past.rules[0].key = 'missing_balance'; }, 'invalid'],
    ['规则 place 不在 places', s => { s.past.rules[0].place = 'NOWHERE'; }, 'invalid'],
    ['事实 place 不在 places', s => { s.past.facts[0].place = 'NOWHERE'; }, 'invalid'],
    ['通知 received 早于抵达', s => { s.past.notices[0].received = 107997; }, 'conflict'],
    ['witness 引用不存在事实', s => {
      s.cast[0].details.push({ id: 'W-MISS', at: 107996, kind: 'witness', text: 'PRIVATE_PUBLIC_FRAGMENT', fact: 'E9' });
    }, 'missing'],
    ['witness 在错地点', s => {
      s.cast[0].details.push({ id: 'W-AT-Z', at: 107996, kind: 'witness', text: 'PRIVATE_PUBLIC_FRAGMENT', fact: 'E1' });
    }, 'conflict'],
    ['细节早于出生', s => { s.cast[0].details[0].at = 98000; }, 'conflict'],
    ['stay 地点不在 places', s => { s.cast[0].stays[0].place = 'NOWHERE'; }, 'scope'],
    ['stay 异地点重叠', s => { s.cast[0].stays.push({ place: 'X', start: 100000, end: 100100 }); }, 'conflict'],
    ['场内在场人不在场景地点', s => { s.exchange.place = 'Y'; }, 'scope'],
    ['换地无路线', s => {
      s.cast[0].stays = [
        { place: 'Z', start: 99000, end: 107000 },
        { place: 'X', start: 107001, end: 108010 },
      ];
    }, 'conflict'],
  ];
  for (const [label, mutate, expected] of cases) {
    const raw = mutated(mutate);
    const code = refusal(await inspectSource(material(raw).port));
    assert.equal(code, expected, label);
    // 同一份无效资料经 loadScene 也必须拒，不签 BoundScene。
    const loadCode = refusal(await loadScene(material(raw).port, makeBook(raw), async () => true));
    assert.equal(loadCode, expected, 'loadScene: ' + label);
  }
});

test('B-18 非法入参与错误分支：坏 pin/坏 selected/端口异常不抛、不外泄文本', async () => {
  const raw = JSON.stringify(baseSource());
  const book = makeBook(raw);

  assert.equal(refusal(await loadScene(null, book, async () => true)), 'invalid');
  assert.equal(refusal(await loadScene(material(raw).port, book, null)), 'invalid');
  for (const pin of [{}, { world: '', anchors: 'a' }, { world: 'a' }, { world: 'a', anchors: 3 }, 'x']) {
    const code = refusal(await loadScene(material(raw).port, { ...book, pin }, async () => true));
    assert.equal(code, 'invalid');
  }
  // selected 缺失或修订对不上。
  assert.equal(
    refusal(await loadScene(material(raw).port, { selected: undefined, pin: book.pin, carry: [] }, async () => true)),
    'missing',
  );
  const wrongRevision = makeSelected(raw);
  wrongRevision.chapter.revision = sha('other text');
  assert.equal(
    refusal(await loadScene(material(raw).port, { selected: wrongRevision, pin: book.pin, carry: [] }, async () => true)),
    'stale',
  );
  // 读取/摘要端口抛错或返回乱型：unavailable，不把异常文本传出去。
  const throwingRead = { read: async () => { throw new Error('SECRET_PATH'); }, hash: sha };
  const readCode = refusal(await loadScene(throwingRead, book, async () => true));
  assert.equal(readCode, 'unavailable');
  const throwingHash = { read: async () => raw, hash: () => { throw new Error('SECRET_HASH'); } };
  assert.equal(refusal(await loadScene(throwingHash, book, async () => true)), 'unavailable');
  const badHash = { read: async () => raw, hash: () => 42 };
  assert.equal(refusal(await inspectSource(badHash)), 'unavailable');
  assert.equal(refusal(await inspectSource(null)), 'invalid');
  assert.equal(refusal(await inspectSource({ read: 1, hash: 2 })), 'invalid');
  // 返回只有固定 code，不夹带路径/异常文本。
  const failure = await loadScene(throwingRead, book, async () => true);
  assert.deepEqual(failure, { ok: false, code: 'unavailable' });
});

test('B-19 partial 真实：本地事实正好 8 条且都够短为 false；第 9 条只留最近 8 条才为 true', async () => {
  const eight = baseSource();
  eight.past.rules = [];
  eight.past.facts = eight.past.facts.filter(fact => fact.id === 'E1' || fact.id === 'E4');
  for (let index = 6; index <= 12; index += 1) {
    eight.past.facts.push({
      id: `E${String(index)}`, at: 107986 + index, place: 'Z', text: `LOCAL_${String(index)}`, readerAt: null,
    });
  }
  const rawEight = JSON.stringify(eight);
  const sceneEight = take(await loadScene(material(rawEight).port, makeBook(rawEight), async () => true));
  assert.equal(sceneEight.writer.local.length, 8);
  assert.equal(sceneEight.writer.partial, false);
  assert.deepEqual(
    sceneEight.writer.local.map(item => item.text),
    ['LOCAL_6', 'LOCAL_7', 'LOCAL_8', 'LOCAL_9', 'LOCAL_10', 'LOCAL_11', 'LOCAL_12', 'LOCAL_VISIBLE_02'],
  );
  assert.ok(sceneEight.writer.local.every(item => item.text.length <= 240 && item.at <= 108000));

  eight.past.facts.push({ id: 'E13', at: 107999, place: 'Z', text: 'LOCAL_13', readerAt: null });
  const rawNine = JSON.stringify(eight);
  const sceneNine = take(await loadScene(material(rawNine).port, makeBook(rawNine), async () => true));
  assert.equal(sceneNine.writer.local.length, 8);
  assert.equal(sceneNine.writer.partial, true);
  assert.equal(sceneNine.writer.local[0].text, 'LOCAL_7');
  assert.equal(sceneNine.writer.local[7].text, 'LOCAL_VISIBLE_02');
  assert.ok(!sceneNine.writer.local.some(item => item.text === 'LOCAL_6'));
});
