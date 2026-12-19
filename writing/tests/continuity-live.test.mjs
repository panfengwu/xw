// Additional integration checks: native-shaped committed cards, action lifetimes, and personal carry.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { markActorObserved } from '../dist/adapters/desktop/actor-binding.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';
import { actorPresetDocument } from './support/fake-native-host.mjs';

const OPEN = 'writing_opening_trial';
const BOOK = 'writing_trial_progress';
const CHAPTER = 'writing_trial_chapter';
const FIRST = 'ORIGINAL。\n';
const SECOND = '乙_B02。\n\nNEXT。\n';
const take = result => { assert.equal(result.ok, true, result.message); return result; };
const chooseFirst = req => ({ selected: [req.questions[0].options[0].label] });
const failClosed = value => {
  assert.equal(value.ok, false);
  assert.deepEqual(Object.keys(value).sort(), ['code', 'message', 'ok']);
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'writer-f02-'));
  const backend = createA1aBackend();
  const h = createA1aHost({ root, backend });
  t.after(() => h.dispose());
  apply(h.ctx, { openingTrial: true, trialProgress: true, trialChapter: true, formalCard: true });
  const agent = h.agent('s1');
  const call = (name, action, args = {}) => h.call(name, { action, ...args }, agent);
  const chapter = (action, args) => call(CHAPTER, action, args);
  const progress = (action = 'resume') => call(BOOK, action);
  const raw = (callId, action, args = {}, signal = new AbortController().signal) =>
    h.registered.get(CHAPTER).execute({ action, ...args }, { callId, agent, signal });
  const review = { verdict: 'pass', summary: 'OK', findings: [] };
  const d = take(await call(OPEN, 'prepare', { chapterTitle: 'T1', text: FIRST }));
  const ref = { draftId: d.draftId, revision: d.revision };
  take(await call(OPEN, 'review', { ...ref, ...review }));
  take(await call(OPEN, 'preview', ref));
  h.answer({ selected: ['记住这本书'] });
  take(await progress('remember'));
  const offer = async (text = SECOND, extra = {}) => {
    const draft = take(await chapter('freeze', { chapterTitle: 'T2', text, ...extra }));
    const key = { draftId: draft.draftId };
    take(await chapter('read', key));
    take(await chapter('review', { ...key, ...review }));
    take(await chapter('preview', key));
    return key;
  };
  const forget = async () => {
    h.answer({ selected: ['清除本书进度'] });
    take(await progress('forget'));
    assert.equal(backend.rowsOf(BOOK).size, 0);
  };
  return { root, h, agent, chapter, progress, raw, offer, forget };
}

function changeProjection(f, transform) {
  const projections = f.h.services.get('sessionProjections');
  const original = projections.getProjections.bind(projections);
  projections.getProjections = (...args) => transform(structuredClone(original(...args).snapshot));
}

test('续章选择兼容原生 getProjections 返回的根层 values', async t => {
  const f = await fixture(t);
  changeProjection(f, snapshot => snapshot);
  take(await f.chapter('start'));
  await f.offer();
  await f.offer('甲_A02');
  f.h.answer(chooseFirst);
  assert.equal(take(await f.chapter('choose')).order, 2);
  assert.equal(take(await f.progress()).text, SECOND);
});

test('同一调用号的第二条矛盾记录不能选', async t => {
  const f = await fixture(t);
  take(await f.chapter('start'));
  await f.offer();
  changeProjection(f, snapshot => {
    const rows = Object.values(snapshot.values.writingChapterTrial.byTurn)[0];
    const text = 'DIFFERENT';
    const revision = 'sha256:' + createHash('sha256').update(text).digest('hex');
    rows.push({ ...rows[0], draftId: 'OTHER', text, revision });
    return { snapshot };
  });
  const before = f.h.asks.length;
  f.h.answer(chooseFirst);
  failClosed(await f.chapter('choose'));
  assert.equal(f.h.asks.length, before);
  assert.equal(take(await f.progress()).text, FIRST);
});

for (const op of ['start', 'read', 'preview']) {
  test(`清除后同调用号重放 ${op} 不再返回正文`, async t => {
    const f = await fixture(t);
    let args = {};
    if (op !== 'start') {
      take(await f.chapter('start'));
      args = await f.offer();
    }
    assert.ok(take(await f.raw('same', op, args)).text);
    await f.forget();
    failClosed(await f.raw('same', op, args));
  });
}

test('书位前进后，重放旧 start 不得退回首章', async t => {
  const f = await fixture(t);
  take(await f.raw('origin', 'start'));
  await f.offer();
  f.h.answer(chooseFirst);
  take(await f.chapter('choose'));
  const v = await f.raw('origin', 'start');
  assert.ok(!v.ok || v.text === SECOND);
});

for (const length of [90, 220]) {
  test(`正文有 ${length} 字共同前缀时，选项可辨别异文`, async t => {
    const f = await fixture(t);
    take(await f.chapter('start'));
    const prefix = 'X'.repeat(length);
    await f.offer(prefix + 'END-A');
    await f.offer(prefix + 'END-B');
    if (length > 100) await f.offer('Y'.repeat(length));
    f.h.answer({ selected: ['取消'] });
    failClosed(await f.chapter('choose'));
    const choices = f.h.asks.at(-1).questions[0].options;
    for (const token of ['END-A', 'END-B']) assert.ok(choices.some(item => item.label.includes(token)));
  });
}

test('无效自定义答复不得推进书位', async t => {
  const f = await fixture(t);
  take(await f.chapter('start'));
  await f.offer();
  f.h.answer(q => ({ ...chooseFirst(q), custom: null }));
  failClosed(await f.chapter('choose'));
  assert.equal(take(await f.progress()).text, FIRST);
});

const makeMaterial = () => ({
  format: 1,
  atlas: { places: ['Z'], roads: [] },
  past: { through: 7, initial: {}, rules: [], facts: [], notices: [] },
  author: { protagonist: 'P1', locked: ['K'], delegated: [], reserved: [] },
  cast: ['P1', 'P2', 'P3'].map(id => ({
    id, born: 0, stays: [{ place: 'Z', start: 0, end: 9 }],
    details: id === 'P3' ? [{ id: 'E', at: 2, kind: 'private', text: 'FIRST' }] : [],
  })),
  exchange: {
    place: 'Z', through: 7, people: ['P1', 'P2', 'P3'],
    reach: [
      { from: 'P1', to: 'P2', sight: true, hearing: 'clear' },
      { from: 'P1', to: 'P3', sight: false, hearing: 'partial' },
    ],
  },
});

async function bind(f) {
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(makeMaterial()));
  f.h.answer({ selected: ['绑定本书资料'] });
  take(await f.chapter('attach'));
  take(await f.chapter('start'));
}

test('已绑定源变化时，重复请求也不得返回旧正文和旧材料', async t => {
  const f = await fixture(t);
  await bind(f);
  take(await f.raw('previous', 'start'));
  const changed = makeMaterial();
  changed.author.protagonist = 'P2';
  await writeFile(join(f.root, '试读场景.json'), JSON.stringify(changed));
  failClosed(await f.raw('previous', 'start'));
  assert.equal(take(await f.progress()).text, FIRST);
});

test('资料的解析目标须在这本书的固定位置', async t => {
  const f = await fixture(t);
  const name = '试读场景.json';
  await mkdir(join(f.root, 'other'));
  await writeFile(join(f.root, 'other', name), JSON.stringify(makeMaterial()));
  const file = f.h.services.get('fs');
  const lookup = file.resolve.bind(file);
  file.resolve = async (path, options) => {
    const target = await lookup(path, options);
    return target.targetKey === join(f.root, name) ? lookup(join('other', name), options) : target;
  };
  f.h.answer({ selected: ['绑定本书资料'] });
  const before = f.h.asks.length;
  failClosed(await f.chapter('attach'));
  assert.equal(f.h.asks.length, before);
});

function installActors(f, step = () => {}) {
  const packets = [];
  f.agent.session.requestHeader = () => ({ config: { provider: 'test', model: 'stub' } });
  f.agent.options = { provider: 'test', model: 'stub' };
  f.h.services.set('agentPresets', {
    resolve: async id => ({ id }),
    readDocument: async id => ({ agentPreset: id, content: actorPresetDocument() }),
    register: async () => async () => {},
  });
  f.h.services.set('llm', { resolveCallConfig: async config => ({ ...config }) });
  f.h.services.set('subagents', {
    getProvider: name => name === 'spawn' ? {
      name, inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    async startActivation(spec) {
      const prompt = spec.prompt[0].text;
      const packet = JSON.parse(prompt.slice(prompt.indexOf('{')));
      packets.push(packet);
      step(packets.length);
      markActorObserved(spec.childId, ['structured_output']);
      const structured = packet.actor === 'P1'
        ? { outcome: 'speak', text: 'FIRST SECOND', privateNote: 'DO_NOT_PUBLISH' }
        : { outcome: 'silent', text: '' };
      return {
        childId: spec.childId, name: 'actor-child', messageId: `M${packets.length}`,
        result: Promise.resolve({ stopReason: 'completed', structured }), async dispose() {},
      };
    },
  });
  return packets;
}

for (const [action, duplicate] of [['choose', true], ['rehearse', true], ['rehearse', false]]) {
  test(`${action} 在途${duplicate ? '重入' : '竞争'}，只允许一份决定`, async t => {
    const f = await fixture(t);
    const packets = installActors(f);
    if (action === 'rehearse') await bind(f);
    else {
      take(await f.chapter('start'));
      await f.offer();
    }
    const asked = Promise.withResolvers();
    const answer = Promise.withResolvers();
    const before = f.h.asks.length;
    f.h.answer(async request => { asked.resolve(); await answer.promise; return chooseFirst(request); });
    f.h.answer(chooseFirst);
    const initial = f.raw('R1', action);
    await asked.promise;
    const other = f.raw(duplicate ? 'R1' : 'R2', action);
    // A distinct caller must be rejected while the first decision is still pending.
    if (!duplicate) await other;
    answer.resolve();
    const [one, two] = await Promise.all([initial, other]);
    take(one);
    if (duplicate) assert.deepEqual(one, two);
    else failClosed(two);
    assert.equal(f.h.asks.length, before + 1);
    assert.equal(packets.length, action === 'rehearse' ? 3 : 0);
  });
}

async function plan(f) {
  f.h.answer({ selected: ['允许本场试演'] });
  const r = take(await f.chapter('rehearse'));
  const ref = r.rows.find(row => row.actor === 'P1').ref;
  assert.ok(ref);
  return {
    selected: [ref],
    deliveries: [
      { ref, to: 'P2', channel: 'heard', fragment: 'FIRST SECOND', recognized: true },
      { ref, to: 'P3', channel: 'half_heard', fragment: 'FIRST' },
    ],
  };
}

test('第二拍独立中止后不再追加请求或保留片段', async t => {
  const f = await fixture(t);
  await bind(f);
  const controller = new AbortController();
  const packets = installActors(f, count => { if (count === 4) controller.abort(); });
  const response = await f.raw('respond', 'respond', await plan(f), controller.signal);
  failClosed(response);
  assert.equal(packets.length, 4);
});

test('跨章保留本人所说、听者认源、另一人匿名半句；普通同字记忆不丢不重', async t => {
  const f = await fixture(t);
  await bind(f);
  const packets = installActors(f);
  const next = take(await f.chapter('respond', await plan(f)));
  await f.offer('FIRST SECOND。', { retain: next.retainable });
  f.h.answer(chooseFirst);
  take(await f.chapter('choose'));
  take(await f.chapter('start'));
  await plan(f);
  const [a, b, c] = ['P1', 'P2', 'P3'].map(person => packets.slice(-3).find(row => row.actor === person));
  assert.deepEqual(a.priorScene.said, [{ text: 'FIRST SECOND', times: 1 }]);
  assert.deepEqual(b.priorScene.heard, [{ channel: 'heard', fragment: 'FIRST SECOND', recognizedFrom: 'P1', times: 1 }]);
  assert.deepEqual(c.priorScene.heard, [{ channel: 'half_heard', fragment: 'FIRST', times: 1 }]);
  assert.equal(c.memories.filter(x => x.text === 'FIRST').length, 1);
  assert.deepEqual(c.perceived, []);
  assert.doesNotMatch(JSON.stringify(c), /SECOND|DO_NOT_PUBLISH|P1/);
});
