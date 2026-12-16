// The host reads literal Markdown. Build first; verify both phases before writing either.
import { readFile, writeFile } from 'node:fs/promises';
import { segmentHabits, worldRegisterGuidance } from '../dist/adapters/desktop/segment-guidance.js';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--check'))
  throw new Error('usage: node scripts/sync-author-habits.mjs [--check]');
const changes = [];
for (const phase of ['draft', 'readback']) {
  const skill = 'writing-author-' + phase;
  const path = new URL(`../skills/${skill}/SKILL.md`, import.meta.url);
  const raw = await readFile(path, 'utf8');
  const text = raw.replace(/\r\n/gu, '\n');
  const start = '<!-- habits:begin -->';
  const end = '<!-- habits:end -->';
  const world = worldRegisterGuidance(phase);
  const left = text.indexOf(start);
  const right = text.indexOf(end);
  if (left < 0 || right <= left || left !== text.lastIndexOf(start) || right !== text.lastIndexOf(end)
      || text.slice(right + end.length).trim() !== world)
    throw new Error('阶段标记缺失、重复或错序：' + skill);
  const next = text.slice(0, left + start.length) + '\n' + segmentHabits(phase) + '\n' + text.slice(right);
  if (next !== text) changes.push({ path, skill, next: raw.includes('\r\n') ? next.replaceAll('\n', '\r\n') : next });
}
if (args[0] === '--check' && changes.length)
  throw new Error('技能与资源不同步，请先运行 pnpm run sync:habits：' + changes.map(c => c.skill).join(', '));
for (const { path, next } of changes) await writeFile(path, next, 'utf8');
