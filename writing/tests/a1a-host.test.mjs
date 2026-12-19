/**
 * A1a C｜宿主问答与存储的独立单元测试（离线、内存宿主替身）。
 *
 * 只依赖已编译契约与宿主适配器：../dist/application/trial-progress-contract.js、
 * ../dist/adapters/desktop/trial-progress-host.js；storageDomain/userQuestions/
 * workspaceRegistry 均为内存替身（storageDomain 模拟 per-record 建表、同域二开
 * already-open、put/update/delete 与打开时逐条 parse），不读真实宿主、不联网、不装包。
 *
 * 失败信号约定：create/replace/remove 的拒绝必须携带契约业务 code 的 Error。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrialProgressHost } from '../dist/adapters/desktop/trial-progress-host.js';
import {
  TRIAL_ERROR_CONFLICT,
  TRIAL_ERROR_STALE,
  TRIAL_ERROR_UNAVAILABLE,
  TRIAL_LINE,
  TRIAL_RECORD_VERSION,
  TRIAL_STORAGE_NAME,
  TRIAL_STORAGE_TABLE,
  TRIAL_STORAGE_VERSION,
} from '../dist/application/trial-progress-contract.js';

const REVISION_A = 'sha256:' + 'a1'.repeat(32);
const REVISION_B = 'sha256:' + 'b2'.repeat(32);

/** 构造一条结构完全合法的记录；overrides 可改顶层，overrides.selected 只改选中来源。 */
function makeRecord(overrides = {}) {
  const { selected, ...top } = overrides;
  const base = {
    recordVersion: TRIAL_RECORD_VERSION,
    bookId: 'book-A1a-01',
    workspaceId: 'ws-01',
    canonicalDirDigest: 'digest-' + 'd0'.repeat(24),
    trialLine: TRIAL_LINE,
    consentVersion: 1,
    grantedAtIso: '2026-12-18T00:00:00.000Z',
    selected: {
      sessionId: 'session-01',
      draftId: 'draft-01',
      revision: REVISION_A,
      chapterTitle: '第一章',
      text: '甲把杯子放在桌上。\n',
      reviewCallId: 'call-review-01',
      previewCallId: 'call-preview-01',
      previewedAt: 1700000000000,
    },
    textSha256: REVISION_B,
    revisionCount: 1,
    checksum: 'checksum-' + 'c0'.repeat(24),
  };
  return { ...base, ...top, selected: { ...base.selected, ...selected } };
}

/** 内存 storageDomain 替身：打开时按 layout 建表并逐条 parse，同域二开抛 already-open。 */
function createStorageDomain(seed = []) {
  const rows = new Map(seed.map(([key, value]) => [key, value]));
  const events = { opens: [], puts: [], updates: [], deletes: [], closes: 0 };
  let handle = null;
  const domain = {
    async open(request) {
      events.opens.push({
        name: request?.name,
        version: request?.version,
        layout: request?.layout,
        tables: Object.keys(request?.tables ?? {}),
      });
      if (handle) throw Object.assign(new Error('already-open'), { code: 'already-open' });
      const booksSchema = request?.tables?.[TRIAL_STORAGE_TABLE]?.valueSchema;
      if (!booksSchema || typeof booksSchema.parse !== 'function') throw new Error('missing-books-schema');
      for (const value of rows.values()) booksSchema.parse(value);
      const table = {
        get(key) { return rows.get(key); },
        entries() { return [...rows.entries()]; },
        async put(key, value) { events.puts.push({ key, value }); rows.set(key, value); },
        async update(key, updater) {
          if (!rows.has(key)) throw Object.assign(new Error('missing-key'), { code: 'missing-key' });
          rows.set(key, updater(rows.get(key)));
        },
        async delete(key) {
          if (!rows.has(key)) throw Object.assign(new Error('missing-key'), { code: 'missing-key' });
          rows.delete(key);
        },
      };
      handle = {
        table: (name) => (name === TRIAL_STORAGE_TABLE ? table : undefined),
        close: async () => { events.closes += 1; handle = null; },
      };
      return handle;
    },
  };
  return { domain, rows, events, isOpen: () => handle !== null };
}

/** 可编程 userQuestions 替身：handler({request, concurrent}) 返回 {answers} 或抛错；concurrent 按调用时刻判定。 */
function createQuestions(handler) {
  const asks = [];
  let pending = 0;
  return {
    asks,
    ask(request) {
      asks.push({ questions: request?.questions, agent: request?.agent, signal: request?.signal });
      pending += 1;
      const concurrent = pending > 1;
      return Promise.resolve()
        .then(() => handler({ request, concurrent }))
        .finally(() => { pending -= 1; });
    },
  };
}

/** 固定编号 workspaceRegistry 替身；byPath 映射可在测试中改写以模拟同路径新身份。 */
function createRegistry() {
  const byPath = new Map();
  const calls = [];
  return {
    byPath,
    calls,
    async resolveByPath(path) {
      calls.push(path);
      const found = byPath.get(path);
      return found ? { workspaceId: found.workspaceId, canonicalPath: found.canonicalPath, status: found.status } : undefined;
    },
  };
}

function makeHost({ seed = [], answers, registry, domain } = {}) {
  const storage = domain ?? createStorageDomain(seed);
  const questions = createQuestions(answers ?? (async () => { throw new Error('无回答脚本'); }));
  const workspaceRegistry = registry ?? createRegistry();
  const ports = { storageDomain: storage.domain, userQuestions: questions, workspaceRegistry };
  return { host: createTrialProgressHost(ports), storage, questions, workspaceRegistry };
}

/** 断言拒绝为携带指定业务 code 的 Error。 */
async function assertCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof Error, '应拒绝 Error 实例');
    assert.equal(error.code, code, '业务 code 不符');
    return true;
  });
}

test('并发首开共享唯一句柄，首建排队后可读当前', async () => {
  const { host, storage } = makeHost();
  const recordA = makeRecord({ bookId: 'book-A' });
  const recordB = makeRecord({ bookId: 'book-B' });
  await Promise.all([
    host.withBooks((books) => books.create('k-A', recordA)),
    host.withBooks((books) => books.create('k-B', recordB)),
  ]);
  assert.equal(storage.events.opens.length, 1, '同域二开不得重新打开');
  assert.deepEqual(storage.events.opens[0], {
    name: TRIAL_STORAGE_NAME,
    version: TRIAL_STORAGE_VERSION,
    layout: 'per-record',
    tables: [TRIAL_STORAGE_TABLE],
  });
  await host.withBooks((books) => {
    assert.deepEqual(books.get('k-A'), recordA);
    assert.equal(books.entries().length, 2);
  });
  assert.equal(storage.events.puts.length, 2);
  await host.dispose();
});

test('create 键已存在 → conflict，绝不无条件覆盖', async () => {
  const { host, storage } = makeHost();
  const first = makeRecord({ bookId: 'book-A' });
  const second = makeRecord({ bookId: 'book-B' });
  await host.withBooks((books) => books.create('k-1', first));
  await assertCode(host.withBooks((books) => books.create('k-1', second)), TRIAL_ERROR_CONFLICT);
  assert.equal(storage.rows.get('k-1').bookId, 'book-A');
  assert.equal(storage.events.puts.length, 1, '冲突时不得再次 put');
  await host.dispose();
});

test('askBlocking 唯一题号单选：透传 spec/agent/signal，空自定义合法', async () => {
  const controller = new AbortController();
  const { host, questions } = makeHost({
    answers: async () => ({ answers: [{ id: 'trial-progress-consent', selected: ['记住这本书'], custom: '' }] }),
  });
  const spec = { id: 'trial-progress-consent', question: '是否记住这本书？', options: ['记住这本书', '仅本次试读'] };
  const agent = { session: 'root-session' };
  const outcome = await host.askBlocking(spec, agent, controller.signal);
  assert.equal(outcome.kind, 'answered');
  assert.deepEqual(outcome.answers, [{ id: 'trial-progress-consent', selected: ['记住这本书'] }]);
  assert.equal(questions.asks.length, 1);
  assert.equal(questions.asks[0].questions.length, 1);
  assert.equal(questions.asks[0].questions[0], spec);
  assert.equal(questions.asks[0].agent, agent);
  assert.equal(questions.asks[0].signal, controller.signal);
  await host.dispose();
});

test('重入问答与已中止信号 → declined，不代选不降级', async () => {
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const { host, questions } = makeHost({
    answers: async ({ concurrent }) => {
      if (concurrent) throw Object.assign(new Error('已有阻塞问题'), { name: 'QuestionBusyError' });
      await firstGate;
      return { answers: [{ id: 'q-1', selected: ['记住这本书'] }] };
    },
  });
  const spec = { id: 'q-1', question: '是否记住？', options: ['记住这本书', '仅本次试读'] };
  const first = host.askBlocking(spec, { session: 'root-session' });
  const second = host.askBlocking(spec, { session: 'root-session' });
  const secondOutcome = await second;
  assert.equal(secondOutcome.kind, 'declined');
  assert.equal(secondOutcome.reason, 'rejected');
  releaseFirst();
  const firstOutcome = await first;
  assert.equal(firstOutcome.kind, 'answered');

  const aborted = new AbortController();
  aborted.abort();
  const before = questions.asks.length;
  const cancelled = await host.askBlocking(spec, { session: 'root-session' }, aborted.signal);
  assert.equal(cancelled.kind, 'declined');
  assert.equal(cancelled.reason, 'cancelled');
  assert.equal(questions.asks.length, before, '已中止的信号不得再进通道');
  await host.dispose();
});

test('空答与结构不符 → declined，通道每次只问一次', async () => {
  const responses = [
    [{ answers: [] }, 'empty'],
    [{}, 'malformed'],
    [{ answers: [{ id: 'q-1' }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: [] }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书', '仅本次试读'] }] }, 'malformed'],
    [{ answers: [{ id: 'other', selected: ['记住这本书'] }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书'] }, { id: 'q-1', selected: ['仅本次试读'] }] }, 'malformed'],
  ];
  for (const [response, reason] of responses) {
    const { host, questions } = makeHost({ answers: async () => response });
    const spec = { id: 'q-1', question: '是否记住？', options: ['记住这本书', '仅本次试读'] };
    const outcome = await host.askBlocking(spec, { session: 'root-session' });
    assert.equal(outcome.kind, 'declined');
    assert.equal(outcome.reason, reason);
    assert.equal(questions.asks.length, 1);
    await host.dispose();
  }
});

test('未知标签与夹带非空自定义 → malformed；空自定义与精确单选 → answered', async () => {
  const cases = [
    [{ answers: [{ id: 'q-1', selected: ['第三选项'] }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书'], custom: '再加一句' }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书'], custom: 0 }] }, 'malformed'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书'], custom: '' }] }, 'answered'],
    [{ answers: [{ id: 'q-1', selected: ['记住这本书'] }] }, 'answered'],
  ];
  for (const [response, expected] of cases) {
    const { host } = makeHost({ answers: async () => response });
    const spec = { id: 'q-1', question: '是否记住？', options: ['记住这本书', '仅本次试读'] };
    const outcome = await host.askBlocking(spec, { session: 'root-session' });
    if (expected === 'answered') {
      assert.equal(outcome.kind, 'answered');
      assert.deepEqual(outcome.answers, [{ id: 'q-1', selected: ['记住这本书'] }]);
    } else {
      assert.equal(outcome.kind, 'declined');
      assert.equal(outcome.reason, expected);
    }
    await host.dispose();
  }
});

test('多书记录并存：替换与清除只作用于目标键', async () => {
  const recordK1 = makeRecord({ bookId: 'book-one', workspaceId: 'ws-one' });
  const recordK2 = makeRecord({ bookId: 'book-two', workspaceId: 'ws-two' });
  const { host } = makeHost({ seed: [['k-one', recordK1], ['k-two', recordK2]] });
  await host.withBooks(async (books) => {
    assert.equal(books.entries().length, 2);
    assert.equal(books.get('k-one').bookId, 'book-one');
    assert.equal(books.get('k-two').bookId, 'book-two');
    await books.replace('k-one', makeRecord({ bookId: 'book-one', selected: { text: '改选稿。\n' }, revisionCount: 2 }), 1);
    assert.equal(books.get('k-one').revisionCount, 2);
    assert.equal(books.get('k-two').revisionCount, 1);
    assert.equal(books.get('k-two').bookId, 'book-two');
    await books.remove('k-two', 1);
    assert.equal(books.get('k-two'), undefined);
    assert.equal(books.get('k-one').selected.text, '改选稿。\n');
  });
  await host.dispose();
});

test('resolveWorkspace 不缓存：同路径新身份即时生效，未解析 → undefined', async () => {
  const registry = createRegistry();
  registry.byPath.set('C:\\story', { workspaceId: 'ws-old', canonicalPath: 'C:\\story', status: 'ok' });
  const { host } = makeHost({ registry });
  assert.deepEqual(await host.resolveWorkspace('C:\\story'), { workspaceId: 'ws-old', canonicalPath: 'C:\\story', status: 'ok' });
  registry.byPath.set('C:\\story', { workspaceId: 'ws-new', canonicalPath: 'C:\\story', status: 'ok' });
  assert.deepEqual(await host.resolveWorkspace('C:\\story'), { workspaceId: 'ws-new', canonicalPath: 'C:\\story', status: 'ok' });
  assert.equal(await host.resolveWorkspace('C:\\nowhere'), undefined);
  registry.byPath.set('C:\\gone', { workspaceId: 'ws-gone', canonicalPath: 'C:\\gone', status: 'missing-dir' });
  assert.equal((await host.resolveWorkspace('C:\\gone')).status, 'missing-dir');
  assert.equal(registry.calls.length, 4);
  await host.dispose();
});

test('打开时逐条严格校验：损坏记录 → 拒绝并持续不可用', async () => {
  const valid = makeRecord();
  const corrupts = [
    { ...valid, selected: { ...valid.selected, revision: 'sha256:xyz' } },
    { ...valid, textSha256: 'plain-text' },
    { ...valid, revisionCount: 'many' },
    { ...valid, extraField: '渗入' },
  ];
  for (const corrupt of corrupts) {
    const { host, storage } = makeHost({ seed: [['k-good', valid], ['k-bad', corrupt]] });
    let entered = false;
    await assertCode(host.withBooks(async () => { entered = true; }), TRIAL_ERROR_UNAVAILABLE);
    assert.equal(entered, false, '损坏时不执行回调');
    assert.equal(storage.isOpen(), false, '损坏时不得留下半开句柄');
    await assertCode(host.withBooks(async () => {}), TRIAL_ERROR_UNAVAILABLE);
    assert.equal(storage.events.opens.length, 2, '重试仍按打开路径拒绝');
  }
  const { checksum, ...missingChecksum } = valid;
  const { host: hostMissing } = makeHost({ seed: [['k-bad', missingChecksum]] });
  await assertCode(hostMissing.withBooks(async () => {}), TRIAL_ERROR_UNAVAILABLE);
});

test('宿主关闭后新句柄重开可读回已授权记录（只读恢复）', async () => {
  const { host: first, storage } = makeHost();
  const record = makeRecord();
  await first.withBooks((books) => books.create('k-1', record));
  await first.dispose();
  assert.equal(storage.events.closes, 1);
  const second = makeHost({ domain: storage }).host;
  await second.withBooks((books) => {
    assert.deepEqual(books.get('k-1'), record);
    assert.equal(books.entries().length, 1);
  });
  assert.equal(storage.events.opens.length, 2);
  await second.dispose();
});

test('replace 在 update 回调内比较旧代次：不符 → conflict，不符不覆盖', async () => {
  const { host, storage } = makeHost();
  const first = makeRecord({ bookId: 'book-A', revisionCount: 1 });
  const second = makeRecord({ bookId: 'book-A', revisionCount: 2, selected: { text: '第二次改选。\n' } });
  const third = makeRecord({ bookId: 'book-A', revisionCount: 3, selected: { text: '第三次改选。\n' } });
  await host.withBooks((books) => books.create('k-1', first));
  await host.withBooks((books) => books.replace('k-1', second, 1));
  assert.equal(storage.rows.get('k-1').revisionCount, 2);
  assert.equal(storage.rows.get('k-1').selected.text, '第二次改选。\n');
  await assertCode(host.withBooks((books) => books.replace('k-1', third, 1)), TRIAL_ERROR_CONFLICT);
  assert.equal(storage.rows.get('k-1').revisionCount, 2, '迟到的旧选择不得覆盖');
  assert.equal(storage.rows.get('k-1').selected.text, '第二次改选。\n');
  await assertCode(host.withBooks((books) => books.replace('k-none', first, 0)), TRIAL_ERROR_STALE);
  await host.dispose();
});

test('撤销与改选相撞：旧代次 remove → conflict，后来改选保留', async () => {
  const { host, storage } = makeHost();
  const first = makeRecord({ bookId: 'book-A', revisionCount: 1 });
  const second = makeRecord({ bookId: 'book-A', revisionCount: 2, selected: { text: '改选稿。\n' } });
  await host.withBooks((books) => books.create('k-1', first));
  await host.withBooks((books) => books.replace('k-1', second, 1));
  await assertCode(host.withBooks((books) => books.remove('k-1', 1)), TRIAL_ERROR_CONFLICT);
  assert.equal(storage.rows.get('k-1').revisionCount, 2, '确认清除不得删掉后来改选的版本');
  assert.equal(storage.rows.get('k-1').selected.text, '改选稿。\n');
  await host.withBooks((books) => books.remove('k-1', 2));
  assert.equal(storage.rows.has('k-1'), false);
  await host.dispose();
});

test('删除后迟到写 → stale，绝不复活记录', async () => {
  const { host, storage } = makeHost();
  const first = makeRecord({ revisionCount: 1 });
  const late = makeRecord({ revisionCount: 2 });
  await host.withBooks((books) => books.create('k-1', first));
  await host.withBooks((books) => books.remove('k-1', 1));
  assert.equal(storage.rows.has('k-1'), false);
  await assertCode(host.withBooks((books) => books.replace('k-1', late, 1)), TRIAL_ERROR_STALE);
  await assertCode(host.withBooks((books) => books.remove('k-1', 1)), TRIAL_ERROR_STALE);
  assert.equal(storage.rows.has('k-1'), false, '缺键后不得自行 put 复活');
  assert.equal(storage.events.puts.length, 1, '迟到写不得触发 put');
  const fresh = makeRecord({ bookId: 'book-A', revisionCount: 1 });
  await host.withBooks((books) => books.create('k-1', fresh));
  assert.equal(storage.rows.get('k-1').bookId, 'book-A');
  assert.equal(storage.events.puts.length, 2);
  await host.dispose();
});

test('dispose 幂等有序：之后不再多问、多写、复建', async () => {
  const { host, storage, questions } = makeHost({
    answers: async () => ({ answers: [{ id: 'q-1', selected: ['记住这本书'] }] }),
  });
  let retained;
  await host.withBooks(async (books) => {
    retained = books;
    await books.create('k-1', makeRecord());
  });
  const first = host.dispose();
  const again = host.dispose();
  assert.equal(first, again, 'dispose 幂等共享同一关闭');
  await first;
  assert.equal(storage.events.closes, 1);
  const opensBefore = storage.events.opens.length;
  await assertCode(host.withBooks(async () => {}), TRIAL_ERROR_UNAVAILABLE);
  assert.equal(storage.events.opens.length, opensBefore, 'dispose 后不得复建句柄');
  const asksBefore = questions.asks.length;
  const outcome = await host.askBlocking({ id: 'q-1', question: '是否记住？', options: ['记住这本书'] }, { session: 'root-session' });
  assert.equal(outcome.kind, 'unavailable');
  assert.equal(outcome.code, TRIAL_ERROR_UNAVAILABLE);
  assert.equal(questions.asks.length, asksBefore, 'dispose 后不得再多问');
  const putsBefore = storage.events.puts.length;
  await assertCode(retained.create('k-2', makeRecord({ bookId: 'book-B' })), TRIAL_ERROR_UNAVAILABLE);
  assert.equal(storage.events.puts.length, putsBefore, 'dispose 后不得再多写');
  await host.dispose();
  assert.equal(storage.events.closes, 1);
});

test('同域二开 already-open 收窄为不可用；关闭后可重开', async () => {
  const storage = createStorageDomain();
  const first = makeHost({ domain: storage });
  await first.host.withBooks((books) => books.create('k-1', makeRecord()));
  const second = makeHost({ domain: storage });
  await assertCode(second.host.withBooks(async () => {}), TRIAL_ERROR_UNAVAILABLE);
  assert.equal(storage.events.opens.length, 2, '第二次打开被领域拒绝，不得拿到句柄');
  await first.host.dispose();
  await second.host.withBooks((books) => {
    assert.equal(books.get('k-1').bookId, 'book-A1a-01');
  });
  assert.equal(storage.events.opens.length, 3, '关闭后允许重开');
  await second.host.dispose();
});

test('未知键 → undefined；通道缺失/异常 → unavailable；存储缺失 → unavailable', async () => {
  const { host } = makeHost();
  await host.withBooks((books) => {
    assert.equal(books.get('k-unknown'), undefined);
    assert.equal(books.entries().length, 0);
  });

  const noQuestions = createTrialProgressHost({
    workspaceRegistry: createRegistry(),
    userQuestions: undefined,
    storageDomain: createStorageDomain().domain,
  });
  const outcome = await noQuestions.askBlocking({ id: 'q-1', question: '是否记住？', options: ['记住这本书'] }, { session: 'root-session' });
  assert.equal(outcome.kind, 'unavailable');
  assert.equal(outcome.code, TRIAL_ERROR_UNAVAILABLE);

  const failing = makeHost({ answers: async () => { throw new Error('通道内部故障'); } });
  const failed = await failing.host.askBlocking({ id: 'q-1', question: '是否记住？', options: ['记住这本书'] }, { session: 'root-session' });
  assert.equal(failed.kind, 'unavailable');
  assert.equal(failed.code, TRIAL_ERROR_UNAVAILABLE);

  const cancelledChannel = makeHost({ answers: async () => { throw Object.assign(new Error('作者关闭了提问'), { name: 'QuestionCancelledError' }); } });
  const cancelled = await cancelledChannel.host.askBlocking({ id: 'q-1', question: '是否记住？', options: ['记住这本书'] }, { session: 'root-session' });
  assert.equal(cancelled.kind, 'declined');
  assert.equal(cancelled.reason, 'cancelled');

  const noStorage = createTrialProgressHost({
    workspaceRegistry: createRegistry(),
    userQuestions: { ask: async () => ({ answers: [] }) },
    storageDomain: undefined,
  });
  await assertCode(noStorage.withBooks(async () => {}), TRIAL_ERROR_UNAVAILABLE);
  await host.dispose();
});
