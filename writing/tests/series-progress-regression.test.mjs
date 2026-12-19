// Ordinary writing: integration regressions between selection, live projections and the host.
// Small synthetic identifiers only. No real DSH installation, user data or model is involved.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createChapterLine } from '../dist/application/series-chapter.js';
import { createA1aBackend, createA1aHost } from './support/a1a-host.mjs';

const hash = s => 'sha256:' + createHash('sha256').update(s).digest('hex');
const remember = '记住这本书';
const clear = '清除本书进度';
const name = 'writing_trial_progress';

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'progress-join-'));
  const backend = createA1aBackend();
  const host = createA1aHost({ root, backend });
  apply(host.ctx, { formalCard: true, openingTrial: true, trialProgress: true, omitTools: ['writing_adopt'] });
  t.after(async () => {
    assert.deepEqual(await readdir(root), []);
    await host.dispose();
  });
  const rows = backend.rowsOf('writing_trial_progress');
  const trial = (action, args, session) => host.call('writing_opening_trial', { action, ...args }, session);
  const run = (action = 'remember', session = 's1') => host.call(name, { action }, session);
  const answer = label => host.answer({ selected: [label] });
  const pick = index => host.answer(req => ({ selected: [req.questions[0].options[index].label] }));
  async function show(text, session = 's1') {
    const d = await trial('prepare', { text, chapterTitle: 'T' }, session);
    const ref = { draftId: d.draftId, revision: d.revision };
    assert.ok((await trial('review', { ...ref, verdict: 'pass', summary: 'R', findings: [] }, session)).ok);
    assert.equal((await trial('preview', ref, session)).text, text);
    return async () => {
      const findings = [{ severity: 'blocking', quote: text, note: 'N' }];
      const v = await trial('review', { ...ref, verdict: 'blocked', summary: 'R2', findings }, session);
      assert.equal(v.verdict, 'blocked');
    };
  }
  return { rows, host, run, answer, pick, show };
}

for (const timing of ['before', 'during']) {
  test(`首章重审阻断 ${timing}：不得写入已失效的原文`, async t => {
    const { show, host, run, rows, answer } = await setup(t);
    const block = await show('B');
    if (timing === 'before') {
      await block();
      answer(remember);
    } else {
      host.answer(async () => { await block(); return { selected: [remember] }; });
    }
    assert.equal((await run()).ok, false);
    assert.equal(rows.size, 0);
    assert.equal(host.asks.length, timing === 'before' ? 0 : 1);
  });
}

test('改选沿用书号和原授权，只推进进度代次', async t => {
  const { show, run, rows, answer, pick } = await setup(t);
  await show('B');
  answer(remember);
  assert.ok((await run()).ok);
  const [[key, previous]] = rows;
  await show('A');
  pick(1);
  assert.ok((await run()).ok);
  assert.equal(rows.size, 1);
  const current = rows.get(key);
  assert.equal(current.selected.text, 'A');
  assert.equal(current.bookId, key);
  assert.equal(current.bookId, previous.bookId);
  assert.equal(current.grantedAtIso, previous.grantedAtIso);
  assert.equal(current.revisionCount, previous.revisionCount + 1);
});

test('两个会话局部 callId 相同不等于同一张卡', async t => {
  const { show, run, answer, pick, host } = await setup(t);
  await show('B', 's1');
  answer(remember);
  assert.ok((await run()).ok);
  await show('A', 's2');
  pick(0);
  assert.ok((await run('remember', 's2')).ok);
  assert.equal((await run('resume', 's2')).text, 'A');
  assert.equal(host.asks.at(-1).questions[0].id, 'trial-progress-pick');
});

for (const deleteBetween of [false, true]) {
  test(`两个会话同一空书位先后答复：迟到授权不能覆盖或复活（中途清除=${deleteBetween}）`, async t => {
    const { show, run, host, rows, answer } = await setup(t);
    await show('B', 's1');
    await show('A', 's2');
    const pause = Promise.withResolvers();
    const started = Promise.withResolvers();
    host.answer(async () => { started.resolve(); await pause.promise; return { selected: [remember] }; });
    answer(remember);
    const late = run('remember', 's1');
    await started.promise;
    assert.ok((await run('remember', 's2')).ok);
    if (deleteBetween) {
      answer(clear);
      assert.ok((await run('forget', 's2')).ok);
    }
    pause.resolve();
    assert.equal((await late).ok, false);
    assert.equal(rows.size, deleteBetween ? 0 : 1);
    const result = await run('resume', 's3');
    if (deleteBetween) assert.equal(result.code, 'trial_progress_missing');
    else assert.equal(result.text, 'A');
  });
}

test('投影有两张同号矛盾卡：不能只找得到匹配的那行就通过', async t => {
  const { show, run, host, rows, answer } = await setup(t);
  await show('B');
  const projections = host.services.get('sessionProjections');
  const get = projections.getProjections.bind(projections);
  projections.getProjections = (...args) => {
    const p = structuredClone(get(...args));
    const list = Object.values(p.snapshot.values.writingOpeningTrial.byTurn)[0];
    list.push({ ...list[0], text: 'A' });
    return p;
  };
  answer(remember);
  assert.equal((await run()).ok, false);
  assert.equal(rows.size, 0);
});

test('已存代次变化不能原样恢复', async t => {
  const { show, run, rows, answer } = await setup(t);
  await show('B');
  answer(remember);
  assert.ok((await run()).ok);
  const [[key, original]] = rows;
  rows.set(key, { ...original, revisionCount: original.revisionCount + 3 });
  const v = await run('resume');
  assert.equal(v.ok, false);
  assert.ok(!Object.hasOwn(v, 'text'));
});

test('长共同开头，两张可点选标签都须显示对应差异', async t => {
  const { show, run, host, answer, pick } = await setup(t);
  const prefix = 'F001'.repeat(60);
  await show(prefix + '乙_B02');
  await show(prefix + '甲_A02');
  answer(remember);
  pick(0);
  assert.ok((await run()).ok);
  const labels = host.asks.at(-1).questions[0].options.map(o => o.label);
  assert.ok(labels.some(l => l.includes('乙_B02')));
  assert.ok(labels.some(l => l.includes('甲_A02')));
});

test('答复同时中止：不可继续保存', async t => {
  const { show, host, rows } = await setup(t);
  await show('B');
  const ctrl = new AbortController();
  host.answer(() => { ctrl.abort(); return { selected: [remember] }; });
  const r = await host.registered.get(name).execute({ action: 'remember' }, {
    agent: host.agent('s1'), signal: ctrl.signal, callId: 'C-abort',
  });
  assert.equal(r.ok, false);
  assert.equal(rows.size, 0);
});

async function chain() {
  const edition = { workspace: 'W', book: 'K', line: 'L', version: 'V1', world: 'G', anchors: 'A' };
  let current = { generation: 1, chapter: {
    edition, parent: null, order: 1, card: 'CA', review: 'RE', draft: 'DR', title: 'T1', text: 'F1', revision: hash('F1'),
  } };
  let n = 0, writes = 0, asks = 0;
  const port = {
    hash, issue: () => `K${++n}`, current: async () => structuredClone(current),
    select: async options => { asks++; return options[0].card; },
    replaceIfCurrent: async (expected, child) => {
      assert.deepEqual(current, expected);
      writes++;
      current = { generation: expected.generation + 1, chapter: structuredClone(child) };
      return true;
    },
  };
  const line = createChapterLine(port);
  assert.ok((await line.start()).ok);
  const make = async () => {
    const d = (await line.freeze('T2', 'B02')).value;
    await line.read(d.draft);
    assert.ok((await line.review({ draftId: d.draft, verdict: 'pass', summary: 'R', findings: [] })).ok);
    return line.preview(d.draft);
  };
  return { line, port, make, revoke: () => { current = undefined; }, counts: () => [asks, writes] };
}

test('成功选版后撤回：不能凭旧 Promise 取回正文', async () => {
  const f = await chain();
  assert.ok((await f.make()).ok);
  assert.ok((await f.line.choose()).ok);
  f.revoke();
  const v = await f.line.choose();
  assert.equal(v.ok, false);
  assert.equal(v.value, undefined);
  assert.deepEqual(f.counts(), [1, 1]);
});

test('无卡时试选不消耗未来有效的人工选择', async () => {
  const f = await chain();
  assert.equal((await f.line.choose()).ok, false);
  assert.ok((await f.make()).ok);
  assert.ok((await f.line.choose()).ok);
  assert.deepEqual(f.counts(), [1, 1]);
});

test('新签发版号和父版相同：拒绝生成自指卡', async () => {
  const f = await chain();
  const ids = ['D1', 'R1', 'V1', 'C2'];
  f.port.issue = () => ids.shift();
  assert.equal((await f.make()).ok, false);
  assert.deepEqual(f.counts(), [0, 0]);
});
