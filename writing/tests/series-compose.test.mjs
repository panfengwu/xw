import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createChapterLine } from '../dist/application/series-chapter.js';
import { composeScene } from '../dist/application/series-compose.js';
import { dispatchBeat, nextRequests } from '../dist/application/series-beat.js';
import { evolveHistory } from '../dist/domain/series-history.js';
import { recallLife } from '../dist/domain/series-life.js';
import { findRoute } from '../dist/domain/series-map.js';
import { actorPrompt } from '../dist/domain/actor-context.js';

const hash = text => 'sha256:' + createHash('sha256').update(text).digest('hex');
const YI = '乙_B02。\n\nB-END。\n';
const JIA = '甲_A02。\n\nA-END。\n';
const EDITION = { workspace: 'T-WS', book: 'T-BOOK', line: 'MAIN', version: 'V01', world: 'G01', anchors: 'K01' };

function take(result) {
  assert.equal(result?.ok, true, JSON.stringify(result));
  return result.value;
}
function failShape(result) {
  assert.equal(result?.ok, false, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'ok']);
  return result.code;
}
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function makeFixture() {
  const edition = { ...EDITION };
  return {
    atlas: {
      edition: { ...edition },
      places: ['X', 'Y', 'Z'],
      roads: [
        { id: 'R1', from: 'X', to: 'Y', days: 2, open: 0, close: 120000 },
        { id: 'R2', from: 'Y', to: 'Z', days: 1, open: 0, close: 120000 },
        { id: 'R3', from: 'X', to: 'Z', days: 8, open: 0, close: 120000 },
      ],
    },
    past: {
      edition: { ...edition },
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
      edition: { ...edition },
      protagonist: 'P01',
      locked: ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES'],
      delegated: ['RANK'],
      reserved: ['RESERVED_ONLY'],
    },
    exchange: {
      edition: { ...edition },
      through: 108000,
      place: 'Z',
      people: ['P01', 'P02', 'P03'],
      reach: [
        { from: 'P01', to: 'P02', sight: true, hearing: 'clear' },
        { from: 'P01', to: 'P03', sight: false, hearing: 'partial' },
      ],
      candidates: [
        { candidateId: 'C1', actor: 'P01', outcome: 'speak', text: 'TURN_01 END', privateNote: 'NEVER_SEND' },
        { candidateId: 'C2', actor: 'P02', outcome: 'act', text: 'NOT_SELECTED' },
      ],
      chosen: ['C1'],
      deliveries: [
        { fromCandidateId: 'C1', toHolder: 'P02', fragment: 'TURN_01 END', basis: 'BACKSTAGE_ONLY', channel: 'heard', recognizedFrom: 'P01' },
        { fromCandidateId: 'C1', toHolder: 'P03', fragment: 'TURN_01', basis: 'BACKSTAGE_ONLY', channel: 'half_heard' },
      ],
    },
  };
}

function reEdition(fixture, edition) {
  fixture.atlas.edition = { ...edition };
  fixture.past.edition = { ...edition };
  fixture.exchange.edition = { ...edition };
  fixture.author.edition = { ...edition };
  return fixture;
}
function sceneFixture(edition) {
  return reEdition(makeFixture(), edition);
}

function parentSelected() {
  const text = 'FIRST。\n';
  return {
    generation: 1,
    chapter: {
      edition: { ...EDITION },
      order: 1,
      parent: null,
      title: 'T1',
      text,
      revision: hash(text),
      draft: 'D01',
      review: 'R01',
      card: 'K01',
    },
  };
}

function makeHost(initial) {
  let selected = structuredClone(initial);
  let seq = 100;
  let hook = null;
  const counts = { select: 0, replace: 0, current: 0, hash: 0, issue: 0 };
  const get = () => (selected === undefined ? undefined : structuredClone(selected));
  const port = {
    hash: text => { counts.hash += 1; return hash(text); },
    issue: () => `S${String(++seq)}`,
    current: async () => {
      counts.current += 1;
      if (hook) return hook(counts.current);
      return get();
    },
    select: async cards => {
      counts.select += 1;
      return (cards.find(card => card.excerpt.includes('乙_B02')) ?? cards[0])?.card ?? null;
    },
    replaceIfCurrent: async (expected, child) => {
      counts.replace += 1;
      assert.deepEqual(expected, selected);
      selected = { generation: expected.generation + 1, chapter: structuredClone(child) };
      return true;
    },
  };
  return {
    port,
    counts,
    get,
    set: value => { selected = value === undefined ? undefined : structuredClone(value); },
    setCurrentHook: fn => { hook = fn; },
  };
}

async function chooseYi() {
  const h = makeHost(parentSelected());
  const line = createChapterLine(h.port);
  take(await line.start());
  for (const text of [YI, JIA]) {
    const d = take(await line.freeze('T2', text));
    assert.equal(take(await line.read(d.draft)).text, text);
    take(await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [] }));
    const shown = take(await line.preview(d.draft));
    assert.equal(shown.order, 2);
    assert.equal(shown.text, text);
  }
  const chosen = take(await line.choose());
  assert.equal(chosen.generation, 2);
  assert.equal(chosen.chapter.text, YI);
  return { h, chosen };
}

test('选乙后六线实接：writer/reader/requests 分流，换世界即拒绝且不推进', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  const before = { ...h.counts };
  const out = take(await composeScene(h.port, f));
  assert.equal(out.writer.previous, YI);
  assert.equal(out.writer.nextOrder, 3);
  assert.equal(out.writer.protagonist, 'P01');
  assert.deepEqual(out.writer.locked, ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES']);
  assert.deepEqual(out.writer.delegated, ['RANK']);
  assert.deepEqual(out.writer.reserved, ['RESERVED_ONLY']);
  assert.equal(out.writer.local.length, 304);
  assert.ok(out.writer.local.every(fact => fact.place === 'Z' && fact.at <= 108000));
  assert.deepEqual(out.writer.local.find(fact => fact.id === 'E2'), { id: 'E2', at: 107999, place: 'Z', text: 'READER_ONLY', readerAt: 108000 });
  assert.ok(out.writer.local.some(fact => fact.id === 'R_BASE@108000' && fact.text === 'CYCLE' && fact.readerAt === null));
  assert.deepEqual(out.reader, ['READER_ONLY']);
  assert.equal(out.requests.length, 3);
  assert.deepEqual(out.requests.map(row => row.actor), ['P01', 'P02', 'P03']);
  for (const row of out.requests) {
    assert.equal(row.prompt, actorPrompt(row.packet));
    assert.doesNotMatch(row.prompt, /BACKSTAGE_ONLY|NEVER_SEND|NOT_SELECTED|NOT_YET_P|RESERVED_ONLY|甲_A02|PRIVATE_PUBLIC_FRAGMENT|FUTURE/);
  }
  assert.ok(out.requests[0].prompt.includes('OWN_P01'));
  assert.ok(out.requests[0].prompt.includes('PUBLIC_FRAGMENT'));
  assert.ok(out.requests[1].prompt.includes('OWN_P02'));
  assert.ok(out.requests[1].prompt.includes('TURN_01 END'));
  assert.ok(out.requests[2].prompt.includes('OWN_P03'));
  assert.ok(out.requests[2].prompt.includes('TURN_01'));
  assert.doesNotMatch(out.requests[2].prompt, /TURN_01 END|PUBLIC_FRAGMENT|OWN_P01|OWN_P02/);
  assert.doesNotMatch(JSON.stringify(out), /甲_A02|NEVER_SEND|NOT_SELECTED|NOT_YET_P|BACKSTAGE_ONLY|PRIVATE_PUBLIC_FRAGMENT|FUTURE/);
  assert.equal(h.counts.select, before.select);
  assert.equal(h.counts.replace, before.replace);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
  assert.equal(h.counts.current, before.current + 2);
  f.atlas.edition = { ...edition, world: 'OTHER' };
  const failed = await composeScene(h.port, f);
  assert.equal(failShape(failed), 'scope');
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

test('选乙后书位改成甲：E 只接当前选定甲，不沾乙', async () => {
  const { h, chosen } = await chooseYi();
  const jiaChapter = { ...structuredClone(chosen.chapter), text: JIA, revision: hash(JIA), card: 'K-JIA' };
  h.set({ generation: 2, chapter: jiaChapter });
  const out = take(await composeScene(h.port, sceneFixture(chosen.chapter.edition)));
  assert.equal(out.writer.previous, JIA);
  assert.equal(out.writer.nextOrder, 3);
  assert.doesNotMatch(JSON.stringify(out), /乙_B02|B-END/);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

test('同文异版：六元组任一不匹配都拒绝', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const mutations = [
    ['workspace', 'OTHER'],
    ['book', 'OTHER'],
    ['line', 'OTHER'],
    ['version', 'V01'],
    ['world', 'OTHER'],
    ['anchors', 'OTHER'],
  ];
  for (const [field, value] of mutations) {
    const mutated = { ...edition, [field]: value };
    const f = sceneFixture(mutated);
    const code = failShape(await composeScene(h.port, f));
    assert.equal(code, 'scope', field);
  }
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

test('断路：消息不到则无凭据；硬留错误早收日期被拒绝', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  f.atlas.roads[0].close = 107997;
  f.past.notices[0].received = null;
  const out = take(await composeScene(h.port, f));
  assert.equal(out.requests.length, 3);
  assert.ok(!out.requests[0].prompt.includes('PUBLIC_FRAGMENT'));
  assert.ok(out.requests[0].prompt.includes('OWN_P01'));
  assert.deepEqual(out.reader, ['READER_ONLY']);
  assert.equal(out.writer.local.length, 304);
  assert.ok(out.writer.local.some(fact => fact.id === 'E2' && fact.text === 'READER_ONLY'));
  assert.doesNotMatch(JSON.stringify(out), /PUBLIC_FRAGMENT/);

  const bad = await composeScene(h.port, (() => {
    const f2 = sceneFixture(edition);
    f2.atlas.roads[0].close = 107997;
    return f2;
  })());
  assert.equal(failShape(bad), 'conflict');
  assert.doesNotMatch(JSON.stringify(bad), /PUBLIC_FRAGMENT|OWN_P01/);
});

test('晚收：截止 107999 未收未披露；到 108000 才收并披露', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const early = sceneFixture(edition);
  early.past.through = 107999;
  early.exchange.through = 107999;
  const outEarly = take(await composeScene(h.port, early));
  assert.ok(outEarly.requests[0].prompt.includes('OWN_P01'));
  assert.ok(!outEarly.requests[0].prompt.includes('PUBLIC_FRAGMENT'));
  assert.deepEqual(outEarly.reader, []);
  assert.equal(outEarly.writer.local.length, 302);
  assert.deepEqual(outEarly.writer.local.find(fact => fact.id === 'E2'), { id: 'E2', at: 107999, place: 'Z', text: 'READER_ONLY', readerAt: null });
  assert.ok(outEarly.writer.local.every(fact => fact.readerAt === null));
  assert.ok(!JSON.stringify(outEarly).includes('108000'));

  const late = sceneFixture(edition);
  const outLate = take(await composeScene(h.port, late));
  assert.ok(outLate.requests[0].prompt.includes('PUBLIC_FRAGMENT'));
  assert.deepEqual(outLate.reader, ['READER_ONLY']);
});

test('错误地理：场所与驻留不符或未知地点拒绝，且不推进书位', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  f.exchange.place = 'X';
  assert.equal(typeof failShape(await composeScene(h.port, f)), 'string');
  const f2 = sceneFixture(edition);
  f2.exchange.place = 'NOWHERE';
  assert.equal(typeof failShape(await composeScene(h.port, f2)), 'string');
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

test('返回前书位或代次漂移、被清除：stale 且不交任何材料', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const drifted = { generation: 3, chapter: { ...structuredClone(chosen.chapter), text: '被换。\n', revision: hash('被换。\n') } };
  let seen = 0;
  h.setCurrentHook(() => { seen += 1; return seen >= 2 ? drifted : h.get(); });
  const r = await composeScene(h.port, sceneFixture(edition));
  assert.equal(failShape(r), 'stale');
  assert.equal(seen, 2);
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);

  const second = await chooseYi();
  let seen2 = 0;
  second.h.setCurrentHook(() => { seen2 += 1; return seen2 >= 2 ? undefined : second.h.get(); });
  const r2 = await composeScene(second.h.port, sceneFixture(second.chosen.chapter.edition));
  assert.equal(failShape(r2), 'stale');
  assert.equal(seen2, 2);

  const third = await chooseYi();
  let seen3 = 0;
  third.h.setCurrentHook(() => { seen3 += 1; return seen3 >= 2 ? { generation: 3, chapter: structuredClone(third.chosen.chapter) } : third.h.get(); });
  const r3 = await composeScene(third.h.port, sceneFixture(third.chosen.chapter.edition));
  assert.equal(failShape(r3), 'stale');
  assert.equal(seen3, 2);
});

test('dispatchBeat 真组包→编号替身交候选→主笔显式选择→按方向下一拍，检查最终消息', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  const out = take(await composeScene(h.port, f));
  const history = take(evolveHistory(f.atlas, f.past, findRoute));
  const lives = f.cast.map(person => take(recallLife(f.atlas, history, person, findRoute)));
  const sent = [];
  const replies = new Map([
    ['P01', { outcome: 'speak', text: '新一句。' }],
    ['P02', { outcome: 'act', text: '点头。' }],
    ['P03', { outcome: 'silent', text: '' }],
  ]);
  const runtime = {
    preflight: async () => ({ ok: true, provider: 'numbered-stub', isolation: 'declared-fresh' }),
    run: async request => {
      sent.push({ actor: request.actor, prompt: request.prompt });
      return {
        status: 'candidate',
        structured: structuredClone(replies.get(request.actor)),
        evidence: {
          actor: request.actor,
          provider: 'numbered-stub',
          model: { provider: 'numbered', model: 'stub' },
          isolation: 'declared-fresh',
          requestVerified: true,
          toolNames: ['structured_output'],
          finalMessage: request.prompt,
          promptSha256: hash(request.prompt),
          startedAt: 'T0',
          endedAt: 'T1',
        },
      };
    },
  };
  let seq = 0;
  const beatPort = { verify: async () => true, issue: () => `B${String(++seq)}`, signal: new AbortController().signal, timeoutMs: 1000 };
  const rows = take(await dispatchBeat(f.exchange, lives, runtime, beatPort));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.holder), ['P01', 'P02', 'P03']);
  assert.equal(rows[0].state, 'candidate');
  assert.equal(rows[0].candidate.outcome, 'speak');
  assert.equal(rows[0].candidate.text, '新一句。');
  assert.equal(rows[1].state, 'candidate');
  assert.equal(rows[1].candidate.outcome, 'act');
  assert.equal(rows[2].state, 'silent');
  assert.equal(rows[2].candidate, undefined);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.map(item => item.prompt), out.requests.map(item => item.prompt));
  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);

  const picked = rows[0].candidate;
  const nextExchange = {
    edition: { ...edition },
    through: 108000,
    place: 'Z',
    people: ['P01', 'P02', 'P03'],
    reach: [
      { from: 'P01', to: 'P02', sight: true, hearing: 'clear' },
      { from: 'P01', to: 'P03', sight: false, hearing: 'partial' },
    ],
    candidates: [{ candidateId: picked.candidateId, actor: 'P01', outcome: 'speak', text: picked.text }],
    chosen: [picked.candidateId],
    deliveries: [
      { fromCandidateId: picked.candidateId, toHolder: 'P02', fragment: '新一句。', basis: 'STUB_BASIS', channel: 'heard', recognizedFrom: 'P01' },
      { fromCandidateId: picked.candidateId, toHolder: 'P03', fragment: '新一', basis: 'STUB_BASIS', channel: 'half_heard' },
    ],
  };
  const next = take(await nextRequests(nextExchange, lives));
  assert.equal(next.length, 3);
  assert.ok(next[1].prompt.includes('新一句。'));
  assert.ok(next[2].prompt.includes('新一'));
  assert.ok(!next[2].prompt.includes('新一句。'));
  assert.ok(!next[1].prompt.includes('点头。'));
  assert.ok(next[1].prompt.includes('OWN_P02'));
  assert.ok(!next[2].prompt.includes('OWN_P01'));
  assert.ok(!next[2].prompt.includes('OWN_P02'));
  assert.ok(next[2].prompt.includes('OWN_P03'));
  for (const row of next) assert.equal(row.prompt, actorPrompt(row.packet));
});

test('不同题材小场景（山城药铺）：不写死编号与文本', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = {
    atlas: {
      edition: { ...edition },
      places: ['NorthGate', 'HerbShop', 'Tower'],
      roads: [
        { id: 'PATH1', from: 'NorthGate', to: 'HerbShop', days: 1, open: 0, close: 1000 },
        { id: 'PATH2', from: 'HerbShop', to: 'Tower', days: 2, open: 0, close: 1000 },
      ],
    },
    past: {
      edition: { ...edition },
      through: 100,
      initial: { rain: 0 },
      rules: [{ id: 'SPRING', key: 'rain', delta: 1, first: 10, last: 100, every: 10, place: 'Tower', text: 'SPRING_RAIN' }],
      facts: [
        { id: 'F_A', at: 95, place: 'HerbShop', text: 'HERB_ARRIVED', readerAt: null },
        { id: 'F_B', at: 96, place: 'HerbShop', text: 'HERB_READER', readerAt: 99 },
        { id: 'F_C', at: 101, place: 'Tower', text: 'LATER', readerAt: null },
      ],
      notices: [{ id: 'M1', fact: 'F_A', holder: 'A', to: 'Tower', depart: 96, received: 99, fragment: 'HERB_ARRIVED' }],
    },
    cast: [
      { id: 'A', born: 0, stays: [{ place: 'Tower', start: 0, end: 200 }], details: [{ id: 'A1', at: 90, kind: 'feeling', text: 'A_OWN' }] },
      { id: 'B', born: 0, stays: [{ place: 'Tower', start: 0, end: 200 }], details: [{ id: 'B1', at: 90, kind: 'belief', text: 'B_OWN' }] },
    ],
    author: { edition: { ...edition }, protagonist: 'A', locked: ['KIND'], delegated: ['JOB'], reserved: ['HIDDEN'] },
    exchange: {
      edition: { ...edition },
      through: 100,
      place: 'Tower',
      people: ['A', 'B'],
      reach: [{ from: 'A', to: 'B', sight: true, hearing: 'clear' }],
      candidates: [
        { candidateId: 'CA', actor: 'A', outcome: 'speak', text: '我去看看。', privateNote: '隐念' },
        { candidateId: 'CB', actor: 'B', outcome: 'silent', text: '' },
      ],
      chosen: ['CA'],
      deliveries: [
        { fromCandidateId: 'CA', toHolder: 'B', fragment: '我去看看。', basis: 'STUB_BACKSTAGE', channel: 'heard', recognizedFrom: 'A' },
      ],
    },
  };
  const out = take(await composeScene(h.port, f));
  assert.equal(out.writer.previous, YI);
  assert.equal(out.writer.nextOrder, 3);
  assert.equal(out.writer.protagonist, 'A');
  assert.equal(out.writer.local.length, 10);
  assert.ok(out.writer.local.every(item => item.text === 'SPRING_RAIN' && item.place === 'Tower'));
  assert.deepEqual(out.reader, ['HERB_READER']);
  assert.equal(out.requests.length, 2);
  assert.deepEqual(out.requests.map(row => row.actor), ['A', 'B']);
  assert.ok(out.requests[0].prompt.includes('A_OWN'));
  assert.ok(out.requests[0].prompt.includes('HERB_ARRIVED'));
  assert.ok(out.requests[1].prompt.includes('B_OWN'));
  assert.ok(out.requests[1].prompt.includes('我去看看。'));
  assert.ok(!out.requests[0].prompt.includes('B_OWN'));
  assert.ok(!out.requests[1].prompt.includes('A_OWN'));
  assert.doesNotMatch(JSON.stringify(out), /P01|P02|P03|TURN_01|READER_ONLY|OWN_P0|PUBLIC_FRAGMENT|甲_A02|隐念/);
});

test('读者披露对照只看已到 readerAt；未来披露日不泄露', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  f.past.facts[1].readerAt = 108001;
  const out = take(await composeScene(h.port, f));
  assert.deepEqual(out.reader, []);
  assert.equal(out.writer.local.length, 304);
  assert.ok(out.writer.local.every(fact => fact.readerAt === null));
  assert.ok(out.writer.local.some(fact => fact.id === 'E2' && fact.text === 'READER_ONLY'));
  assert.ok(!JSON.stringify(out).includes('108001'));
});

test('作者指定主角不由演员第一人替换；可不在场；分栏必须互不重叠', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  f.author.protagonist = 'P02';
  const out = take(await composeScene(h.port, f));
  assert.equal(out.writer.protagonist, 'P02');
  assert.equal(out.requests.length, 3);
  assert.deepEqual(out.requests.map(row => row.actor), ['P01', 'P02', 'P03']);

  const f2 = sceneFixture(edition);
  f2.cast.push({ id: 'P99', born: 99000, stays: [{ place: 'Z', start: 99000, end: 108010 }], details: [] });
  f2.author.protagonist = 'P99';
  const out2 = take(await composeScene(h.port, f2));
  assert.equal(out2.writer.protagonist, 'P99');
  assert.equal(out2.requests.length, 3);
  assert.deepEqual(out2.requests.map(row => row.actor), ['P01', 'P02', 'P03']);
  assert.ok(!JSON.stringify(out2.requests).includes('P99'));

  const f3 = sceneFixture(edition);
  f3.author.protagonist = 'NOBODY';
  assert.equal(failShape(await composeScene(h.port, f3)), 'missing');

  const f4 = sceneFixture(edition);
  f4.author.delegated = ['RANK', 'LOCAL'];
  assert.equal(failShape(await composeScene(h.port, f4)), 'conflict');

  const f5 = sceneFixture(edition);
  f5.cast.push(structuredClone(f5.cast[0]));
  assert.equal(failShape(await composeScene(h.port, f5)), 'conflict');

  const f6 = sceneFixture(edition);
  f6.past.through = 107999;
  assert.equal(failShape(await composeScene(h.port, f6)), 'conflict');

  assert.equal(h.counts.select, 1);
  assert.equal(h.counts.replace, 1);
});

test('输入不可变、输出独立；重复调用计数与结果一致', async () => {
  const { h, chosen } = await chooseYi();
  const edition = chosen.chapter.edition;
  const f = sceneFixture(edition);
  const frozenBefore = JSON.stringify(f);
  deepFreeze(f);
  const before = { ...h.counts };
  const outA = take(await composeScene(h.port, f));
  const outB = take(await composeScene(h.port, f));
  assert.equal(JSON.stringify(f), frozenBefore);
  assert.equal(h.counts.select, before.select);
  assert.equal(h.counts.replace, before.replace);
  assert.equal(h.counts.current, before.current + 4);
  assert.deepEqual(outA, outB);
  outA.writer.local.push({ id: 'X', at: 0, place: 'Z', text: 'MUT', readerAt: null });
  outA.reader.push('MUT');
  outA.requests[0].prompt = 'MUT';
  outA.writer.locked.push('MUT');
  const outC = take(await composeScene(h.port, f));
  assert.deepEqual(outC, outB);
});

test('未登记一章或书位为空：missing，不产材料', async () => {
  const { h } = await chooseYi();
  const empty = { current: async () => undefined, hash: text => hash(text) };
  const r = await composeScene(empty, sceneFixture(h.get().chapter.edition));
  assert.equal(failShape(r), 'missing');
});
