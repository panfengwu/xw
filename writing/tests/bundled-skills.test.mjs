/**
 * 打包后技能发现回归。
 *
 * 将同一个 tgz 解到两个不同临时目录，分别加载各自的 dist 入口，断言
 * writing-author-draft / writing-author-readback / writing-formal-adopt
 * 都从各自包内的 skills/ 读取，且不借旧候选目录。
 *
 * 需要先 build 和 pack，并设置 WRITING_TGZ；未设置时本测试跳过。
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { test } from 'node:test';

const tgz = process.env.WRITING_TGZ;

function readHeaderString(header, offset, length) {
  return header.subarray(offset, offset + length).toString('utf8').replace(/\0.*$/su, '').trim();
}

/** 最小 ustar 解包：pnpm pack 的 tgz 只含普通文件与目录，不需要 pax。 */
async function extractTgz(file, destination) {
  const archive = gunzipSync(await readFile(file));
  let offset = 0;
  let extracted = 0;
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = readHeaderString(header, 0, 100);
    const prefix = readHeaderString(header, 345, 155);
    const fullName = prefix.length === 0 ? name : `${prefix}/${name}`;
    const size = Number.parseInt(readHeaderString(header, 124, 12) || '0', 8);
    const type = String.fromCharCode(header[156] ?? 48);
    offset += 512;
    if (type === '0' || type === '\0') {
      const target = resolve(destination, fullName);
      if (target !== destination && !target.startsWith(destination + sep)) throw new Error(`tar path escape: ${fullName}`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, archive.subarray(offset, offset + size));
      extracted++;
    }
    offset += Math.ceil(size / 512) * 512;
  }
  if (extracted === 0) throw new Error('tgz 中没有解出文件');
}

async function inspectExtracted(root) {
  const pkgRoot = join(root, 'package');
  await stat(join(pkgRoot, 'dist', 'adapters', 'desktop', 'plugin.js'));
  const module = await import(pathToFileURL(join(pkgRoot, 'dist', 'adapters', 'desktop', 'plugin.js')).href);
  const registered = [];
  const effects = [];
  const registeredTools = [];
  const tools = {
    register(tool) { registeredTools.push(tool.name); return () => {}; },
    definitions() { return []; },
    restrict() { return () => {}; },
  };
  module.apply({
    tools,
    effect(callback) { effects.push(callback()); },
    get(name) {
      if (name !== 'skills') return undefined;
      return {
        register(skill) {
          registered.push(skill);
          return () => {};
        },
      };
    },
  }, { openingTrial: true });
  return {
    pkgRoot,
    registeredTools,
    registered,
    effects,
    patch: await readFile(join(pkgRoot, 'cordis.patch.yml'), 'utf8'),
  };
}

test('打出的包解到两个位置后，三个重点技能都从各自包内加载', { skip: tgz === undefined }, async t => {
  if (tgz === undefined) return;
  const a = await mkdtemp(join(tmpdir(), 'dsh-writing-skills-a-'));
  const b = await mkdtemp(join(tmpdir(), 'dsh-writing-skills-b-'));
  t.after(async () => {
    await rm(a, { recursive: true, force: true });
    await rm(b, { recursive: true, force: true });
  });
  await extractTgz(tgz, a);
  await extractTgz(tgz, b);
  const left = await inspectExtracted(a);
  const right = await inspectExtracted(b);

  assert.notEqual(left.pkgRoot, right.pkgRoot);
  for (const side of [left, right]) {
    const manifest = JSON.parse(await readFile(join(side.pkgRoot, 'package.json'), 'utf8'));
    // 0.2.41 增加绑定版按人说听只读提取；随包技能不变。
    assert.equal(manifest.version, '0.2.41');
    assert.equal(side.registered.length, 10, '包内十个技能都应注册');
    assert.ok(side.registeredTools.includes('writing_opening_trial'));
    assert.match(side.patch, /openingTrial: true/u);
    assert.ok(side.patch.includes('name: \'@deepseek-ai/dsh-skill-filesystem\''));
    assert.ok(!side.patch.includes('customSkillDirs'), '不能再用外部 customSkillDirs');
    assert.ok(!side.patch.includes('发布候选'), '不能指向旧候选目录');
    const guide = await import(pathToFileURL(join(side.pkgRoot, 'dist', 'adapters', 'desktop', 'segment-guidance.js')).href);
    for (const [phase, name] of [['draft', 'writing-author-draft'], ['readback', 'writing-author-readback']]) {
      const raw = side.registered.find(skill => skill.name === name)?.content;
      const shared = raw?.match(/<!-- habits:begin -->\n([\s\S]+?)\n<!-- habits:end -->/u)?.[1];
      assert.ok(shared, '包内短场技能必须提供完整阶段正文');
      assert.equal(guide.segmentHabits(phase), shared, '解包后的短场与分段落笔/回读分别一致');
      const source = await readFile(new URL(`../skills/${name}/SKILL.md`, import.meta.url), 'utf8');
      assert.equal(raw, source.replace(/\r\n/gu, '\n').replace(/^---\n[\s\S]*?\n---\n/u, '').trim());
      assert.ok(raw.includes(guide.worldRegisterGuidance(phase)));
    }
    assert.match(guide.nextSegmentGuidance, /接下一段前，读回实际保存的原文/u);
    for (const skill of side.registered) {
      assert.equal(skill.source, 'bundled');
      assert.equal(skill.provider, '@local/dsh-writing');
      assert.ok(skill.path.startsWith(side.pkgRoot + sep), `${skill.name} 必须从本包读取`);
      assert.ok(skill.resourceBase.path.startsWith(side.pkgRoot + sep), `${skill.name} 资源根必须在本包内`);
      assert.ok(!skill.content.startsWith('---\n'), `${skill.name} 正文不应带 frontmatter`);
    }
  }

  const expected = {
    'writing-author-draft': '# 作者习性 · 落笔',
    'writing-author-readback': '# 作者习性 · 同版回读',
    'writing-formal-adopt': '# 正式卡片采用',
  };
  for (const [name, marker] of Object.entries(expected)) {
    const leftSkill = left.registered.find(skill => skill.name === name);
    const rightSkill = right.registered.find(skill => skill.name === name);
    assert.ok(leftSkill, `左侧缺少 ${name}`);
    assert.ok(rightSkill, `右侧缺少 ${name}`);
    assert.ok(leftSkill.content.includes(marker), `左侧 ${name} 内容不对`);
    assert.ok(rightSkill.content.includes(marker), `右侧 ${name} 内容不对`);
    assert.ok(leftSkill.path.startsWith(left.pkgRoot + sep));
    assert.ok(rightSkill.path.startsWith(right.pkgRoot + sep));
    assert.ok(!leftSkill.path.startsWith(right.pkgRoot));
    assert.ok(!rightSkill.path.startsWith(left.pkgRoot));
  }
});
