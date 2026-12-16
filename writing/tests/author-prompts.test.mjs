import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { sep } from 'node:path';
import { test } from 'node:test';
import { segmentHabits } from '../dist/adapters/desktop/segment-guidance.js';
import { loadBundledSkills } from '../dist/adapters/desktop/bundled-skills.js';

const root = new URL('../', import.meta.url);
const skillRoot = new URL('skills/', root);
const read = name => readFile(new URL(name, root), 'utf8');
const skillText = name => read(`skills/${name}/SKILL.md`);
const drafting = 'writing-author-draft';
const readback = 'writing-author-readback';
const traditional = 'writing-traditional-techniques';
const plotting = 'writing-plot-progression';

function phaseLine(patch, skill, marker = '') {
  const rows = patch.split(/\r?\n/u).filter(line => line.includes(skill) && line.includes(marker));
  assert.equal(rows.length, 1, `预设只应有一处 ${skill} 路由（${marker}）`);
  return rows[0];
}

test('作者习性：预设只按起草、同版回读与按需任务路由，不常驻整套习性', async () => {
  const patch = await read('cordis.patch.yml');
  assert.match(phaseLine(patch, drafting, '动笔前'), /起草.*动笔前.*skill.*只讨论设定.*不加载/u);
  assert.match(phaseLine(patch, readback, 'writing_review'), /这一次.*完整原文.*skill.*writing_opening_trial.*writing_review.*只审不改/u);
  assert.match(phaseLine(patch, traditional), /传统笔法.*按需参考.*不默认加载.*不为用笔法另加文字/u);
  assert.match(phaseLine(patch, plotting), /任务确实涉及长篇推进、铺垫或兑现分析.*不默认章章设钩/u);
  assert.doesNotMatch(patch, /偷懒、偏心|对方刚说了什么|白描、侧面烘托|12 组/u);
  assert.match(patch, /按作者本轮明确的要求和写改授权落笔，没说要改的已定事实照旧/u);
  assert.match(phaseLine(patch, drafting, '动笔前'), /未登记新作首章.*writing_opening_trial.*首次起草或按需刷新.*普通续段只重发入口/u);
  assert.match(patch, /omitTools: \['writing_adopt'\]/u);
  assert.match(patch, /allowGlobalTools: \['skill', 'propose_action'\]/u);
  assert.match(patch, /formalCard: true/u);
  assert.doesNotMatch(patch, /formalProbeFailDecisionOnce/u);
});

test('作者习性：随包 skills 由 core 注册，不再声明外部候选目录', async () => {
  const manifest = JSON.parse(await read('package.json'));
  // 0.2.41 增加绑定版按人说听只读提取；作者习性提示不变。
  assert.equal(manifest.version, '0.2.41');
  assert.ok(manifest.files.includes('skills'));
  const patch = await read('cordis.patch.yml');
  assert.ok(!patch.includes('customSkillDirs'), '不能用进程 cwd 相对的外部候选目录');
  assert.ok(!patch.includes('发布候选'), '不能指向旧候选目录');
  assert.match(patch, /@local\/dsh-writing\/core/u);
  const names = [drafting, readback, traditional, plotting, 'writing-formal-adopt', 'writing-story-records', 'writing-character-knowledge', 'writing-relationship-changes', 'writing-plotline-recall', 'writing-backfill-entry'];
  assert.deepEqual((await readdir(skillRoot)).sort(), names.sort());
  for (const name of names) {
    const text = await skillText(name);
    assert.ok(text.startsWith(`---\nname: ${name}\n`) || text.startsWith(`---\r\nname: ${name}\r\n`));
    assert.match(text, /^description: .+/mu);
  }
});

test('随包技能从本包 skills 读取，正文去掉 frontmatter，资源根在技能目录', async () => {
  const bundled = loadBundledSkills();
  assert.equal(bundled.length, 10);
  for (const skill of bundled) {
    assert.equal(skill.source, 'bundled');
    assert.equal(skill.provider, '@local/dsh-writing');
    assert.ok(await readFile(skill.path, 'utf8'));
    assert.ok(!skill.content.startsWith('---\n'));
    assert.ok(skill.path.endsWith(`skills${sep}${skill.name}${sep}SKILL.md`));
    assert.ok(skill.resourceBase.path.endsWith(`skills${sep}${skill.name}`));
  }
  const draft = bundled.find(skill => skill.name === drafting);
  assert.ok(draft?.content.includes('# 作者习性 · 落笔'));
});

test('作者习性：保留共同原则与具体接续/对白问法；回读不自动改稿；可选笔法不混入默认提示', async () => {
  const draft = await skillText(drafting);
  const review = await skillText(readback);
  assert.match(draft, /偷懒、偏心、话不对口、不躲、不圆场/u);
  assert.match(draft, /这几个词说的是怎么落笔，不是让人物照着做/u);
  assert.match(draft, /几个人碰上同一件事，各自先顾的可以不同.*从他听进去、惦记的那一点接/u);
  assert.match(draft, /还没落实的，别按已经办成来接/u);
  assert.doesNotMatch(draft, /把开口前的动作、这句话、对方怎么接连起来|按原文辨明做到哪一步|模糊两种不同结果/u);
  const opening = draft.split('<!-- habits:begin -->')[0];
  assert.doesNotMatch(opening, /writing_story_query|答应送水|不铺权限清单|后文若靠这次回应|能直说就直说/u);
  assert.match(review, /只审不改时不动正文/u);
  assert.match(review, /不把未核实算错或算通过/u);
  assert.match(review, /不新增审核字段/u);
  assert.doesNotMatch(draft + review, /白描、侧面烘托|固定的钩子、高潮和回报/u);
  assert.match(await skillText(traditional), /写手可按需参考传统笔法.*不默认加载.*不为用笔法另加文字/u);
  assert.match(await skillText(plotting), /章末适合引出下一步才留钩子/u);
});


test('故事优先：预设与短场技能区分事情怎么展开和读者怎么跟进，不改变审核授权', async () => {
  const [patch, draft, review] = await Promise.all([read('cordis.patch.yml'), skillText(drafting), skillText(readback)]);
  assert.match(patch, /习性按本场取用，不是打分项或写盘授权/u);
  assert.doesNotMatch(patch, /再选写法|要写人做事就看行动和结果|同处有几面就一起看.*不在各组之间平均使劲/u);
  assert.match(phaseLine(patch, readback, '先把全稿'), /先把全稿当小说读一遍.*再用各组习性回核/u);
  assert.match(draft, /有前文，就接原文里已经发生的事.*让读者跟着事情经历/u);
  assert.match(draft, /人物怎么应对，本身就是故事/u);
  assert.match(draft, /真想写的动作、闲话、细节和场面照写，不必先证明它有用/u);
  assert.match(draft, /事情没办完，这一场也可以收/u);
  assert.match(review, /先把全稿当小说从头读完.*沿着原文.*再沿事情的实际经过，用各组习性回看具体位置.*原文成立就留，不按组找问题/u);
  assert.match(review, /现有 summary.*有原文依据.*不只报时序/u);
  assert.match(review, /只审不改时不动正文/u);
});

test('世界观语态：短场前后投送分开，按现行原文取材且不加审核门槛', async () => {
  const [patch, draft, review] = await Promise.all([read('cordis.patch.yml'), skillText(drafting), skillText(readback)]);
  assert.match(patch, /落笔前.*全书文风约定不随本场人名筛掉.*没查到不等于没有设定/u);
  assert.match(phaseLine(patch, drafting, '动笔前'), /动笔前.*落笔世界观语态/u);
  assert.match(phaseLine(patch, readback, '世界观语态回读'), /完整原文.*世界观语态回读/u);
  assert.match(draft, /^## 世界观语态 · 落笔前$/mu);
  assert.match(draft, /已定事实、人物当时相信什么、读者已经知道什么/u);
  assert.match(draft, /叙述者不必模仿人物说话，古代背景也不必刻意用古辞/u);
  assert.match(draft, /规矩起了作用，不等于要当场讲透.*读者这会儿还缺哪一点.*放在叙述里直说也行/u);
  assert.doesNotMatch(draft, /世界观语态 · 同版回读/u);
  assert.match(review, /如果这场本来就靠某条规矩或某层关系作决定，原文哪一笔让人看出它改变了谁的说法或做法？/u);
  assert.match(review, /本来不靠它不补；原文已经看得出来不动；确实靠它却看不出来，只指出具体那一处/u);
  assert.match(review, /只审不改，不因这条提示新增审核字段或阻断/u);
  assert.doesNotMatch(review, /世界观语态 · 落笔前/u);
});


test('02/05 的落笔与回读在短场和分段一致：认出人与地方，分清归属和请示', async () => {
  const [draft, review] = await Promise.all([skillText(drafting), skillText(readback)]);
  const segmentedDraft = segmentHabits('draft');
  const segmentedReadback = segmentHabits('readback');
  for (const material of [draft, segmentedDraft]) {
    assert.match(material, /人物、地方进场，读者这会儿需要认到哪儿，就先写到哪儿/u);
    assert.match(material, /让人认得出的一笔，不一定是外貌/u);
    assert.match(material, /地方可以从环境写出来，不必先报名字.*已有定名，这时适合说就带出来/u);
    assert.match(material, /中间那段略了也接得上，可以直接写到新场/u);
    assert.match(material, /归谁、谁管、谁能作主、要不要请示，哪一层真影响这一步.*不铺权限清单/u);
  }
  for (const material of [review, segmentedReadback]) {
    assert.match(material, /认不住重要人物、看不清所在.*认得出人、看得清地方.*不铺外貌、地名清单/u);
    assert.match(material, /人物缺的是可辨认的外貌特征.*场所缺的是“是什么地方”、名称或环境空间的那一两笔/u);
    assert.match(material, /查账、调取或处置.*归谁、谁管、这次谁能作主、谁还得请示.*不必补成权限清单/u);
  }
  const opening = draft.split('<!-- habits:begin -->')[0];
  assert.doesNotMatch(opening, /不硬补外貌或地名|重要人物或场所初次入场/u);
  assert.notEqual(segmentedDraft, segmentedReadback, '两阶段投送不能合并成一份');
});

test('短场 skill 实读完整阶段习性：与十二组分段投送一致，不依赖模型追链接', async () => {
  for (const [phase, name] of [['draft', drafting], ['readback', readback]]) {
    const markdown = (await skillText(name)).replace(/\r\n/gu, '\n');
    const material = markdown.match(/<!-- habits:begin -->\n([\s\S]+?)\n<!-- habits:end -->/u)?.[1];
    assert.equal(material, segmentHabits(phase));
    assert.equal([...material.matchAll(/^### (\d{2})｜/gmu)].length, 12);
    assert.match(material, /偷懒与使用边界/u);
    if (phase === 'draft') {
      assert.equal(material, (await read('resources/author-habits-draft.md')).trim());
      assert.match(material, /是答应、推托还是拒绝.*差别抹掉/u);
      assert.match(material, /后面靠的是对方听岔了.*不必当场说破真意/u);
      assert.equal([...material.matchAll(/后文若靠这次回应往下走/gu)].length, 1);
    } else {
      assert.equal(material, (await read('resources/author-habits-readback.md')).trim());
      assert.match(material, /答应、推托、拒绝还是听岔/u);
    }
    assert.match(material, /^### 06｜眼睛也能看旁边/mu);
    assert.match(material, /^### 09｜旧事和眼下$/mu);
  }
});

test('旧状态按需查：预设、故事记录技能、工具说明不再要求每场重查', async () => {
  const [patch, skill, tools] = await Promise.all([read('cordis.patch.yml'), skillText('writing-story-records'), read('src/adapters/desktop/tools.ts')]);
  const rule = phaseLine(patch, 'writing_story_query', '读回前章后');
  assert.match(rule, /已读原文足以确认的就照着接；眼下要靠、还拿不准的.*scope=scene.*scope=pending/u);
  assert.match(rule, /标待核的记录先回查原章.*结清待核.*索引状态不变/u);
  assert.match(skill, /已读原文足以确认的照接；本场要用而未核实的旧状态或承诺/u);
  assert.match(tools, /续写读回真实前章后，已读原文足以确认的照接；本场要用而未核实的现状或承诺.*scope=scene.*scope=pending/u);
});

test('立项和资料提示只使用已启用的受限写工具，不把要看草稿当作登记授权', async () => {
  const patch = await read('cordis.patch.yml');
  assert.doesNotMatch(patch, /用(?: write| edit)\b/u);
  assert.match(patch, /写入 \/ 保存 \/ 整理成资料.*writing_write_file.*writing_edit_file/u);
  assert.match(patch, /未登记新作的第一章.*writing-author-draft.*writing_opening_trial.*prepare.*不写文件、不登记/u);
  assert.match(patch, /首章交稿前.*prepare.*writing-author-readback.*review.*preview.*宿主原样显示/u);
  assert.match(patch, /作者明确同意保存首章并登记.*writing_opening_trial.*save.*宿主单独确认/u);
});
