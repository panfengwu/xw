/**
 * Bundle 清单检查：manifest 导出、补丁行、作者可见文案与图标资源。
 * 只验证文件与静态形状；安装后的行、图标与详情页渲染仍需在真实宿主观测。
 */

import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { test } from 'node:test';

const readJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const readText = async path => readFile(new URL(path, import.meta.url), 'utf8');

test('manifest：可作为本地 bundle 安装，入口指向编译后的桌面插件', async () => {
  const manifest = await readJson('../package.json');
  assert.equal(manifest.name, '@local/dsh-writing');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(manifest.exports['.'], './client-host.js');
  assert.equal(manifest.exports['./core'], './dist/adapters/desktop/plugin.js');
  assert.equal(manifest.exports['./client'], './client.js');
  assert.equal(manifest.exports['./icon'], './icon.svg');
  assert.ok(Object.keys(manifest.exports).includes('./locale/*.json'));
  for (const included of ['dist', 'client.js', 'client-host.js', 'cordis.patch.yml', 'skills', 'locale/*.json', 'icon.svg']) {
    assert.ok(manifest.files.includes(included), `files 缺少 ${included}`);
  }
  const entry = await stat(new URL('../dist/adapters/desktop/plugin.js', import.meta.url));
  assert.equal(entry.isFile(), true);
});

test('预设补丁：注册写作预设与写作插件，文件写入走受限工具', async () => {
  const patch = await readText('../cordis.patch.yml');
  assert.ok(patch.includes("id: preset-writing"));
  assert.ok(patch.includes("name: '@deepseek-ai/dsh-agent-preset'"));
  assert.ok(patch.includes('id: writing'));
  assert.ok(patch.includes("name: '@local/dsh-writing/core'"));
  assert.ok(patch.includes("name: '@deepseek-ai/dsh-persona'"));
  assert.ok(patch.includes("name: '@deepseek-ai/dsh-tool-ask-user'"));
  assert.ok(patch.includes("name: '@deepseek-ai/dsh-tool-fs'"));
  assert.ok(patch.includes('read: true'));
  assert.ok(patch.includes('write: false'));
  assert.ok(patch.includes('edit: false'));
  assert.ok(patch.includes('applyPatch: false'));
  assert.ok(patch.includes("id: writing-action-cards"));
  assert.ok(patch.includes("id: writing-client-action-cards"));
  assert.ok(patch.includes('omitTools: [\'writing_adopt\']'));
  assert.ok(patch.includes('formalCard: true'));
  assert.ok(patch.includes('writing-formal-adopt'));
  for (const phrase of ['立项', '设定资料', 'writing_begin', 'writing_draft', 'writing_review', 'writing_preview', 'writing_write_file', 'writing_edit_file', 'writing_delete_file', '多条支线', 'read', '卡片', 'propose_action']) {
    assert.ok(patch.includes(phrase), `预设提示缺少 ${phrase}`);
  }
});

test('作者可见元数据：中英文标题与说明齐全，没有悬空的详情文档', async () => {
  const en = await readJson('../locale/en.json');
  const zh = await readJson('../locale/zh.json');
  for (const [locale, meta] of [['en', en.meta], ['zh', zh.meta]]) {
    assert.equal(typeof meta.title, 'string');
    assert.ok(meta.title.length > 0);
    assert.equal(typeof meta.description, 'string');
    assert.ok(meta.description.length > 40, `${locale} 说明太短`);
    assert.equal(meta.detail, undefined, '没有配图时不应声明 meta.detail');
  }
  assert.ok(zh.meta.description.includes('试稿'));
  assert.ok(zh.meta.description.includes('鸿蒙'));
  assert.ok(en.meta.description.includes('Harmony'));
});

test('图标：自包含 SVG，尺寸小，无脚本、字体文本或外链', async () => {
  const icon = await readText('../icon.svg');
  const info = await stat(new URL('../icon.svg', import.meta.url));
  assert.ok(info.size < 256 * 1024, '图标超过 256 KiB');
  assert.ok(icon.trimStart().startsWith('<svg'));
  assert.ok(icon.includes('viewBox="0 0 36 36"'));
  for (const forbidden of ['<script', '<text', '<image', 'foreignObject', '<style', 'onload=']) {
    assert.equal(icon.includes(forbidden), false, `图标不应包含 ${forbidden}`);
  }
  assert.equal(/(?:href|src)\s*=\s*["']https?:/u.test(icon), false, '图标不应引用远程资源');
});
