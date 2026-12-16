/**
 * F2 只读人物长期资料：按接点与作者标注取用，证据不成立只报待核。
 *
 * 迁入 0.2.11 只读原型的边界，不新增角色视图、不写文件、不改正式索引。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHARACTER_PROFILES_PATH, CHARACTER_PROFILE_SCENE_LIMIT } from '../dist/index.js';
import { createFixture } from './support/fixtures.mjs';
import {
  exampleProfiles,
  profileAlternateChapters,
  profileChapters,
} from './support/readonly-examples.mjs';

const ok = value => {
  assert.equal(value.ok, true, JSON.stringify(value));
  return value;
};
const ids = view => view.entries.map(row => row.noteId);
const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const historical = n => Object.fromEntries(Object.entries(profileChapters).slice(0, n));

async function setup(t, { chapters = profileChapters, alternate = false, example, install = true } = {}) {
  const f = await createFixture({
    title: '湖门两只匣·人物长期资料夹具',
    branches: [
      { id: 'main', title: '正文版', dir: '正文', chapters },
      ...(alternate ? [{ id: 'alternate', title: '备选版', dir: '备选', chapters: profileAlternateChapters }] : []),
    ],
  });
  t.after(() => f.cleanup());
  const index = JSON.parse(await f.readText('.writing/project.json'));
  const folder = join(f.root, ...CHARACTER_PROFILES_PATH.split('/'));
  const data = example === undefined ? exampleProfiles(index) : structuredClone(example);
  assert.equal(data.projectId, index.projectId);
  const put = (doc = data) => writeFile(folder, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  if (install) await put();
  const begin = async (branch = 'main') => {
    f.author.branchOutcome = request => ({
      kind: 'chosen',
      chapterId: request.candidates.find(row => row.branchId === branch)?.chapterId,
    });
    return ok(await f.service.begin(f.ctx, {}));
  };
  const query = (session, fields = {}, ctx = f.ctx) => f.service.queryCharacterProfile(ctx, {
    continuationId: session.continuationId, person: '箬姐', topic: '托付', ...fields,
  });
  return { ...f, index, data, folder, put, begin, query };
}

/** 只读观察：记录读取路径，任何写操作都直接失败。 */
function observeReads(f) {
  const readPaths = [];
  const fs = f.ctx.workspace;
  const workspace = new Proxy(fs, {
    get(target, key) {
      if (key === 'readText') return path => { readPaths.push(path); return target.readText(path); };
      if (['list', 'createFile', 'replaceFile', 'deleteFile'].includes(key)) return () => { throw new Error(`Readonly query used ${key}`); };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { readPaths, ctx: { ...f.ctx, workspace } };
}

test('F2 同人换对象：柳嫂、青舟与未指定对象各取自己的旧选择，不扫不相干的经历', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const watched = observeReads(f);
  const liu = ok(await f.query(current, { counterpart: '柳嫂' }, watched.ctx));
  assert.equal(liu.view, 'writer');
  assert.equal(liu.throughOrder, 8);
  assert.deepEqual(liu.person, { id: 'xiaruo', name: '夏箬' });
  assert.deepEqual(ids(liu), ['liu-clarified', 'liu-claim', 'hold-until-ready']);
  assert.deepEqual(liu.entries.map(x => x.chapterOrder), [5, 2, 7]);
  assert.equal(liu.moreMatching, true);
  assert.equal(liu.entries.length, CHARACTER_PROFILE_SCENE_LIMIT);
  assert.ok(liu.entries.every(x => x.status === 'verified' && x.basis.sourceStatus === 'verified'));
  assert.match(liu.entries[0].basis.quote, /柳嫂当面改口/u);
  assert.match(liu.entries[1].basis.quote, /她没说换人/u);
  assert.doesNotMatch(JSON.stringify(liu), /棚号|写进册里|雨下透了|直接说棚号记不清/u);
  assert.deepEqual(watched.readPaths, [`.writing/work/${current.continuationId}.json`, '.writing/project.json',
    '正文/第008章-避雨.md', CHARACTER_PROFILES_PATH,
    '正文/第005章-指人.md', '正文/第002章-代收.md', '正文/第007章-扶匣.md']);

  const zhou = ok(await f.query(current, { person: 'xiaruo', counterpart: '青舟' }));
  assert.deepEqual(ids(zhou), ['zhou-shed', 'hold-until-ready', 'book-before-leaving']);
  assert.doesNotMatch(JSON.stringify(zhou), /她没说换人|当面改口/u);

  const general = ok(await f.query(current));
  assert.deepEqual(ids(general), ['hold-until-ready', 'book-before-leaving', 'letter-seal']);
  const unrelated = ok(await f.query(current, { topic: '封信' }));
  assert.deepEqual(unrelated.entries, [], '出现过该字眼不等于匹配作者标注的主题');
  const strictOther = ok(await f.query(current, { counterpart: '陌生人' }));
  assert.deepEqual(ids(strictOther), ['hold-until-ready', 'book-before-leaving', 'letter-seal']);
});

test('F2 旧接点与平行版本：不投后章、别版、未登记旧事', async t => {
  const later = await setup(t, { alternate: true });
  const early = await setup(t, { chapters: historical(4), alternate: true, example: later.data });
  assert.equal(await readFile(early.folder, 'utf8'), await readFile(later.folder, 'utf8'));
  const e = await early.begin();
  const watched = observeReads(early);
  const at4 = ok(await early.query(e, { counterpart: '柳嫂' }, watched.ctx));
  assert.deepEqual(ids(at4), ['liu-claim', 'book-before-leaving', 'letter-seal']);
  assert.equal(at4.throughOrder, 4);
  assert.doesNotMatch(JSON.stringify(at4), /指着的伙计|船里扶稳|凭收条/u);
  assert.ok(!watched.readPaths.some(path => path.startsWith('备选/') || /第00[5-8]章/u.test(path)));
  const parallel = ok(await later.query(await later.begin('alternate'), { counterpart: '柳嫂' }));
  assert.equal(parallel.branchId, 'alternate');
  assert.deepEqual(ids(parallel), ['other-version']);
  assert.doesNotMatch(JSON.stringify(parallel), /写进册里|她没说换人/u);
});

test('F2 失效证据只发待核及位置，不发观察或坏引文，也不补拿第四条', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const note = f.data.characters[0].notes.find(x => x.id === 'liu-clarified');
  const quote = note.basis.quote;
  note.basis.quote = '并不存在的获准侧写。';
  note.observation = '这条没有证据的作者概括';
  await f.put();
  let view = ok(await f.query(current, { counterpart: '柳嫂' }));
  assert.deepEqual(view.entries[0], {
    noteId: note.id, chapterId: note.basis.chapterId, chapterOrder: 5, status: 'needs_review', reason: 'quote_missing',
  });
  assert.deepEqual(ids(view), ['liu-clarified', 'liu-claim', 'hold-until-ready']);
  assert.doesNotMatch(JSON.stringify(view), /作者概括|并不存在|写进册里/u);

  note.basis.quote = quote;
  const revision = note.basis.revisionId;
  note.basis.revisionId = `sha256:${'0'.repeat(64)}`;
  await f.put();
  view = ok(await f.query(current, { counterpart: '柳嫂' }));
  assert.equal(view.entries[0].reason, 'file_changed');

  note.basis.revisionId = revision;
  await f.put();
  await writeFile(join(f.root, '正文', '第005章-指人.md'), `${quote}未登记的补字。`, 'utf8');
  view = ok(await f.query(current, { counterpart: '柳嫂' }));
  assert.equal(view.entries[0].reason, 'file_changed');
  assert.equal(view.entries[0].basis, undefined);
});

test('F2 未配置与被拒绝的参数：不代建资料，不开放角色视图或章位覆盖', async t => {
  const f = await setup(t, { install: false });
  const current = await f.begin();
  const missing = ok(await f.query(current));
  assert.equal(missing.source, 'not_configured');
  assert.deepEqual(missing.entries, []);
  await assert.rejects(readFile(f.folder, 'utf8'), { code: 'ENOENT' }, '只读查询不能创建资料文件');

  const project = await f.service.initProject(f.ctx, { title: '重复登记也只为取下一个索引' }).catch(() => undefined);
  void project;
  const notWriter = await f.service.queryCharacterProfile(f.ctx, {
    continuationId: current.continuationId, person: '箬姐', topic: '托付', view: 'character',
  });
  assert.equal(notWriter.ok, true, '服务层不读未声明的参数，角色视图不因传参而出现');
  assert.equal(notWriter.view, 'writer');
  assert.doesNotMatch(JSON.stringify(notWriter), /perceivedText|withheld/u);
});

test('F2 只读：查询前后作者资料、正文与正式索引哈希一致，不写工作区', async t => {
  const f = await setup(t);
  const current = await f.begin();
  const files = ['.writing/project.json', CHARACTER_PROFILES_PATH,
    ...Array.from({ length: 8 }, (_, i) => `正文/第00${String(i + 1)}章-${['封信', '代收', '棚号', '写册', '指人', '结账', '扶匣', '避雨'][i]}.md`)];
  const before = new Map(await Promise.all(files.map(async path => [path, await sha(join(f.root, ...path.split('/')))])));
  const watched = observeReads(f);
  ok(await f.query(current, { counterpart: '柳嫂' }, watched.ctx));
  ok(await f.query(current, { counterpart: '青舟' }, watched.ctx));
  const after = new Map(await Promise.all(files.map(async path => [path, await sha(join(f.root, ...path.split('/')))])));
  assert.deepEqual(after, before);
});

test('F2 工具入口：默认不注册；显式开启后按原参数可用，越界参数仍拒绝', async t => {
  const f = await setup(t);
  const { apply } = await import('../dist/adapters/desktop/plugin.js');
  const { createFakeDshHost } = await import('./support/fake-dsh-host.mjs');
  const host = createFakeDshHost({ root: f.root });
  apply(host.ctx, { characterProfiles: true, plotlineLedger: true });
  assert.equal(host.registered.has('writing_character_profile'), true);
  assert.equal(host.registered.has('writing_plotline_ledger'), true);
  assert.equal(host.registered.has('writing_plotline_ledger_at'), true);
  const exec = host.exec({ id: f.ctx.sessionId, session: { id: f.ctx.sessionId, header: { cwd: f.root } } });
  const current = await f.begin();
  const profile = host.registered.get('writing_character_profile');
  const view = await profile.execute({ continuationId: current.continuationId, person: '箬姐', topic: '托付', counterpart: '柳嫂' }, exec);
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.deepEqual(view.entries.map(row => row.noteId), ['liu-clarified', 'liu-claim', 'hold-until-ready']);
  await assert.rejects(profile.execute({ continuationId: current.continuationId, person: '箬姐', topic: '托付', view: 'character' }, exec), /角色视图|参数/u);
  await assert.rejects(profile.execute({ person: '箬姐', topic: '托付' }, exec), /continuationId/u);

  const ledger = host.registered.get('writing_plotline_ledger');
  const notConfigured = await ledger.execute({ continuationId: current.continuationId }, exec);
  assert.equal(notConfigured.ok, true, JSON.stringify(notConfigured));
  assert.equal(notConfigured.source, 'not_configured');
  await assert.rejects(ledger.execute({ continuationId: current.continuationId, branchId: 'main' }, exec), /branchId|throughOrder/u);
  const at = host.registered.get('writing_plotline_ledger_at');
  await assert.rejects(at.execute({ continuationId: current.continuationId, throughOrder: 0 }, exec), /continuationId/u);
});