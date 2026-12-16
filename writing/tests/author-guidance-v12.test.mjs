import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadBundledSkills } from '../dist/adapters/desktop/bundled-skills.js';
import { segmentHabits, nextSegmentGuidance, wholeStoryReadbackGuidance, worldRegisterGuidance } from '../dist/adapters/desktop/segment-guidance.js';

const skills = loadBundledSkills();
const body = phase => skills.find(s => s.name === 'writing-author-' + phase).content;
const short = body('draft'), back = body('readback');
const draft = segmentHabits('draft'), review = segmentHabits('readback');
const headings = s => [...s.matchAll(/^### (\d{2}｜.+)$/gmu)].map(m => m[1]);

test('两条路线的十二组同题、同序、分开投送；既没有旧标题也没有隐藏补句', () => {
  assert.deepEqual(headings(draft), headings(review));
  assert.equal(headings(draft).length, 12);
  for (const [phase, resource] of [['draft',draft], ['readback',review]]) {
    assert.equal(body(phase).split(resource).length, 2);
    assert.equal(body(phase).split(worldRegisterGuidance(phase)).length, 2);
    assert.doesNotMatch(resource, /旧事回来，改变|\*\*(?:创作|回读)时：|<!-- habits:|^## 世界观语态/mu);
  }
  assert.equal(review.split('把开口前的动作、这句话、对方怎么接连起来').length, 2);
  assert.equal(review.split('按原文辨明做到哪一步').length, 2);
});

test('写手有选材权；时间可跳、后果要接，保留直写、情绪与视角边界', () => {
  for (const guide of [draft, short]) {
    assert.match(guide, /别只看哪句交代得最全/u);
    assert.match(guide, /接住前文，不必从上一刻写起/u);
    assert.match(guide, /已经发生的事和留下的后果照旧/u);
    assert.match(guide, /先动了.*还没想明白/u);
    assert.match(guide, /换了一件事，人的心情也不归零.*轮不到他说话/u);
    assert.match(guide, /记得不等于此刻在意/u);
    assert.match(guide, /艺术相通，媒介有别.*镜头和调度留在幕后/u);
    assert.match(guide, /没说出口的心事，叙述也能直接写给读者/u);
    assert.match(guide, /写给读者知道的事，不等于人物也知道/u);
    assert.doesNotMatch(guide, /审美建议|同版原句|给本版|未核实算错/u);
  }
  assert.match(nextSegmentGuidance, /不必紧挨上一刻.*不必等事情办完才收/u);
});

test('回读保留多种解释，区分读者联想、认知和事实；不因风格自动改稿', () => {
  for (const guide of [review, back]) {
    assert.match(guide, /读者想到了一起，原文未必就认定两者有因果/u);
    assert.match(guide, /没有表情、回忆或改口，不等于没受影响/u);
    assert.match(guide, /忘了、发觉自己忘了、认定事情没办成/u);
    assert.match(guide, /不自动算他知道/u);
    assert.match(guide, /不强改成动作/u);
    assert.match(guide, /审美建议不冒充逻辑阻断/u);
    assert.match(guide, /只审不改时不动正文.*授权范围.*按新版再审.*不自动改稿、保存或采用/u);
  }
  assert.match(back, /已读原文足以确认的就照接.*writing_story_query.*未登记首章没有前章/u);
  assert.match(wholeStoryReadbackGuidance, /同版原句.*只试读、不提采用卡/u);
});

test('实际加载的写作、回读和普通续段较 0.2.11 短，未塞入试写答案、术语清单或角色职业指令', () => {
  const segments = [nextSegmentGuidance + draft + worldRegisterGuidance('draft'),
    wholeStoryReadbackGuidance + review + worldRegisterGuidance('readback')];
  for (const [guide, previousLength] of [[short,4199], [back,3593], [segments[0],4069], [segments[1],2964], [nextSegmentGuidance,218]]) {
    assert.ok(guide.length < previousLength);
    assert.doesNotMatch(guide, /许禾|小蓉|陆官员|暮云深|夏箬|蓝箱子|门板|《后门》|《知否》|蒙太奇|分镜表|你是.*(?:导演|演员|编剧)|情绪值|疲劳值/u);
  }
});

// Exercise the real build-time synchronizer against disposable copies only.
async function copyForSync(t) {
  const temp = await realpath(tmpdir());
  const dir = await mkdtemp(join(temp, 'habits-sync-'));
  t.after(async () => {
    assert.equal(await realpath(dir), dir);
    assert.equal(dirname(dir), temp);
    await rm(dir, { recursive: true, force: true });
  });
  const script = 'scripts/sync-author-habits.mjs';
  const pathFor = phase => 'skills/writing-author-' + phase + '/SKILL.md';
  const resource = phase => 'resources/author-habits-' + phase + '.md';
  for (const file of [script,'dist/adapters/desktop/segment-guidance.js','package.json',
    ...['draft','readback'].flatMap(phase => [resource(phase),pathFor(phase)])]) {
    const p = join(dir,file);
    await mkdir(dirname(p), { recursive:true });
    await writeFile(p,await readFile(new URL('../' + file, import.meta.url)),{flag:'wx'});
  }
  return {
    pathFor, resource,
    run: (...args) => spawnSync(process.execPath,[script,...args],{cwd:dir,encoding:'utf8',timeout:10000,windowsHide:true}),
    read: file => readFile(join(dir,file),'utf8'),
    write: (file,text) => writeFile(join(dir,file),text),
  };
}

test('--check 只读拒绝过期技能，重建保留入口、语态和 CRLF，再同步幂等', async t => {
  const f = await copyForSync(t);
  const file = f.pathFor('draft'), src = f.resource('draft');
  const crlf = (await f.read(file)).replaceAll('\n','\r\n');
  await f.write(file,crlf);
  await f.write(src,(await f.read(src)).replace('松的是表达','校验标记：松的是表达'));
  const fail = f.run('--check');
  assert.equal(fail.status,1);
  assert.match(fail.stderr,/不同步.*writing-author-draft/u);
  assert.equal(await f.read(file),crlf);
  assert.equal(f.run().status,0);
  const expected = crlf.replace('松的是表达','校验标记：松的是表达');
  assert.equal(await f.read(file),expected);
  assert.equal(f.run('--check').status,0);
  assert.equal(f.run().status,0);
  assert.equal(await f.read(file),expected);
});

test('回读同步标记缺失、重复、错序或语态错相均拒绝，不部分覆盖先前的落笔技能', async t => {
  const f = await copyForSync(t);
  const file = f.pathFor('readback'), good = await f.read(file), draftFile = f.pathFor('draft');
  const stale = (await f.read(draftFile)).replace('艺术相通','测试漂移');
  await f.write(draftFile,stale);
  const begin = '<!-- habits:begin -->', end = '<!-- habits:end -->';
  for (const bad of [good.replace(begin,''), good.replace(end,end+end),
    good.replace(begin,'@@').replace(end,begin).replace('@@',end),good.replace('## 世界观语态 · 同版回读','## 世界观语态 · 落笔前')]) {
    await f.write(file,bad);
    const reply=f.run();
    assert.equal(reply.status,1);
    assert.match(reply.stderr,/标记缺失|缺少或重复/u);
    assert.equal(await f.read(draftFile),stale);
    assert.equal(await f.read(file),bad);
  }
});

for (const phase of ['draft','readback']) {
  test(phase + ' 资源缺组、重号、空正文、混入旧双阶段或额外标题一律拒绝', async t => {
    const f = await copyForSync(t);
    const resource=f.resource(phase), original=await f.read(resource);
    for (const broken of [original.split('### 12｜')[0],original.replace('### 09｜','### 08｜'),
      original.replace(/### 04｜([^\n]+)[\s\S]*?### 05｜/u,'### 04｜$1\n\n### 05｜'),
      original+'\n**回读时：**另一份正文',original+'\n## 附加阶段\n',original+'\n<!-- habits:end -->']) {
      assert.notEqual(broken,original);
      await f.write(resource,broken);
      const reply=f.run('--check');
      assert.equal(reply.status,1);
      assert.match(reply.stderr,/缺少共同原则或十二组|组号不连续或正文为空|资源混入/u);
    }
  });
}
