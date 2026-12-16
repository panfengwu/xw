/**
 * 旧包默认开关对照（开发脚本，不随包发布）。
 *
 * 把已解包的 0.2.16 候选与新候选分别挂到同一个测试宿主上，只比较默认配置下
 * 注册的工具名与全局收窄；不读取用户作品、不安装、不调用模型。
 *
 * 用法：node scripts/compare-baseline-default.mjs --baseline <解包目录> --candidate <解包目录>
 */

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function fakeHost() {
  const registered = new Map();
  const restrictions = [];
  const disposers = [];
  const ctx = {
    tools: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
      definitions() { return []; },
      restrict(filter) { restrictions.push(filter); return () => undefined; },
      guard() { return () => undefined; },
    },
    get() { return undefined; },
    effect(callback) {
      const disposer = callback();
      if (typeof disposer === 'function') disposers.push(disposer);
    },
  };
  return { ctx, registered, restrictions };
}

async function loadPackage(directory) {
  const manifestPath = join(directory, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const entry = join(directory, 'dist', 'adapters', 'desktop', 'plugin.js');
  const module = await import(pathToFileURL(entry).href);
  const host = fakeHost();
  module.apply(host.ctx);
  return {
    name: manifest.name,
    version: manifest.version,
    tools: [...host.registered.keys()].sort(),
    restrictions: host.restrictions.length,
  };
}

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1]]);
  return pairs;
}, []));
if (args.baseline === undefined || args.candidate === undefined) {
  console.error('用法：node scripts/compare-baseline-default.mjs --baseline <解包目录> --candidate <解包目录>');
  process.exit(2);
}

const baseline = await loadPackage(resolve(args.baseline));
const candidate = await loadPackage(resolve(args.candidate));
const report = {
  baseline: { name: baseline.name, version: baseline.version, toolCount: baseline.tools.length, restrictions: baseline.restrictions },
  candidate: { name: candidate.name, version: candidate.version, toolCount: candidate.tools.length, restrictions: candidate.restrictions },
  added: candidate.tools.filter(tool => !baseline.tools.includes(tool)),
  removed: baseline.tools.filter(tool => !candidate.tools.includes(tool)),
  sameDefault: baseline.tools.length === candidate.tools.length
    && baseline.tools.every((tool, index) => tool === candidate.tools[index])
    && baseline.restrictions === candidate.restrictions,
};
console.log(JSON.stringify(report, null, 2));
if (!report.sameDefault) process.exitCode = 1;
