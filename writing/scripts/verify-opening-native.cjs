const assert = require('node:assert/strict');
const { mkdtemp, readdir, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

// Run with the installed DSH executable in ELECTRON_RUN_AS_NODE mode. No profile,
// model, network, or desktop installation is used. Author consent is a fixture.
async function main() {
  const modules = process.env.DSH_OPENING_NATIVE_MODULES;
  const pkg = process.env.DSH_OPENING_NATIVE_PACKAGE;
  if (!modules || !pkg) throw new Error('set DSH_OPENING_NATIVE_MODULES and DSH_OPENING_NATIVE_PACKAGE');
  const host = (name, entry = 'index.js') => import(pathToFileURL(join(modules, name, 'lib', entry)).href);
  const [cordis, systemPrompt, tools, storage, projections, executor, fsModule, plugin] = await Promise.all([
    host('cordis'), host('dsh-system-prompt'), host('dsh-tools'), host('dsh-session'), host('dsh-session-projection'),
    host('dsh-tool-executor-native'), host('dsh-fs-local'), import(pathToFileURL(join(pkg, 'dist/adapters/desktop/plugin.js')).href),
  ]);
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'dsh-opening-native-preview-'));
  try {
    const setup = '虚构作品：旧门刚刚打开。\n';
    await writeFile(join(root, '设定资料.md'), setup, 'utf8');
    const ctx = new cordis.Context();
    const mount = unit => ctx.plugin(unit);
    await mount(systemPrompt.SystemPrompt);
    await mount(tools.ToolsService);
    await mount(projections.SessionProjectionRegistry);
    await mount(fsModule.default);
    await mount({ name: 'opening-native-probe-binding', apply(scope) {
      scope.provide('workingDirectory', { get: () => root });
      scope.provide('userQuestions', { async ask(request) {
        assert.equal(request.questions[0].header, '保存首章并登记');
        return { answers: [{ id: request.questions[0].id, selected: ['取消'] }] };
      } });
    } });
    await mount({ name: plugin.name, inject: plugin.inject, apply(scope) { plugin.apply(scope, { openingTrial: true }); } });
    const id = storage.SessionId('session-opening-native-probe');
    const session = storage.Session.create(id);
    const agent = { id, session };
    const native = new executor.NativeToolExecutor(ctx);
    const events = [];
    const endReason = { kind: 'completed' };
    let seq = 0;
    async function call(turn, step, action, args) {
      session.append('step/start', { turn, step });
      const callId = `opening-probe-${++seq}`;
      const result = await native.execute({ agent, signal: new AbortController().signal,
        log: { turn, step }, calls: [{ type: 'tool-call', id: callId, name: 'writing_opening_trial', arguments: JSON.stringify({ action, ...args }) }] });
      session.append('step/end', { turn, step });
      assert.equal(result.results.length, 1);
      assert.equal(result.results[0].result.isError, false, JSON.stringify(result));
      return result.results[0].result;
    }
    const texts = ['旧门打开。\r\n\r\n  她没进去。\n', '她抹掉门环上的灰，先听里面的动静。', '下雨时，门从里面开了。  '];
    let current;
    for (let turn = 1; turn <= 3; turn++) {
      session.append('turn/start', { turn });
      const prepared = await call(turn, 1, 'prepare', { chapterTitle: '旧门', text: texts[turn - 1] });
      const { draftId, revision } = prepared.value;
      current = { draftId, revision };
      assert.equal(prepared.value.text, texts[turn - 1]);
      const reviewed = await call(turn, 2, 'review', { ...current, verdict: 'pass', summary: '检查同一版全文。' });
      assert.equal(reviewed.value.ok, true);
      const preview = await call(turn, 3, 'preview', current);
      assert.equal(preview.meta.text, texts[turn - 1]);
      assert.ok(!preview.content.some(block => block.type === 'text' && block.text.includes(texts[turn - 1])));
      session.append('turn/end', { turn, reason: endReason });
    }
    session.append('turn/start', { turn: 4 });
    const denied = await call(4, 1, 'save', { ...current, projectTitle: '隔离试作' });
    assert.equal(denied.value.code, 'unregistered_write_declined');
    session.append('turn/end', { turn: 4, reason: endReason });
    for (let i = 0; i < session.seq; i++) events.push(session.eventAt(storage.SessionSeq(i)));
    const resultEvents = events.filter(e => e.type === 'tool/result');
    assert.deepEqual(resultEvents.filter(e => e.data.meta?.kind === 'writing-opening-preview-v1').map(e => e.data.turn), [1, 2, 3]);
    assert.deepEqual(await readdir(root), ['设定资料.md']);
    const snapshot = ctx.sessionProjections.snapshot(session, ['writingOpeningTrial']).values.writingOpeningTrial;
    assert.deepEqual([1, 2, 3].map(turn => snapshot.byTurn[turn][0].text), texts);
    assert.equal(snapshot.byTurn[4], undefined);
    const cold = storage.Session.create(id, JSON.parse(JSON.stringify(events)));
    const coldView = ctx.sessionProjections.snapshot(cold, ['writingOpeningTrial']).values.writingOpeningTrial;
    assert.deepEqual(coldView, snapshot);
    return { nativeToolExecutor: true, nativeSessionReplay: true, nativeProjection: true,
      previewsPerTurn: Object.fromEntries(Object.entries(snapshot.byTurn).map(([turn, records]) => [turn, records.length])),
      cancelledTurnHasPreview: false, projectFiles: await readdir(root), packageFolder: basename(resolve(pkg)) };
  } finally {
    const resolvedRoot = await realpath(root);
    assert.equal(dirname(resolvedRoot), parent, 'test cleanup must stay under the verified temp parent');
    assert.match(basename(resolvedRoot), /^dsh-opening-native-preview-[a-z0-9]+$/iu);
    await rm(resolvedRoot, { recursive: true, force: true });
  }
}

const output = process.env.DSH_OPENING_NATIVE_OUTPUT;
if (!output) throw new Error('set DSH_OPENING_NATIVE_OUTPUT');
main().then(report => writeFile(output, JSON.stringify({ ok: true, ...report }, null, 2), 'utf8')).catch(async error => {
  await writeFile(output, JSON.stringify({ ok: false, detail: error.stack ?? String(error) }, null, 2), 'utf8');
  process.exitCode = 1;
});
