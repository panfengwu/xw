#!/usr/bin/env node
/**
 * 0.2.7 → 0.2.4 的安全回退演练工具。
 *
 * 它不会把 0.2.4 当成能读 v3 索引的包，也不会删掉原索引里的 storyRecords 或 knowledgeRecords。
 * 做法是：原作品原地不动；复制一份完整工作区作为「0.2.4 兼容副本」，
 * 在副本里写 v1 索引和 v3 记录旁车文件，再把副本交给 0.2.4 使用。
 *
 * 用法：
 *   node scripts/rollback-to-0.2.4.mjs <作品目录> <兼容副本目录>
 */

import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProjectIndex } from '../dist/index.js';

const INDEX_REL = '.writing/project.json';
const SIDECAR_REL = '.writing/story-records.v3.json';
const WORK_REL = '.writing/work';
const PRESERVED_WORK_REL = '.writing/work-0.2.6-preserved';

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function isInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
}

async function ensureEmptyDirectory(path) {
  if (await exists(path)) {
    const entries = await readdir(path);
    if (entries.length > 0) throw new Error(`兼容副本目录已存在且非空：${path}`);
    return;
  }
  await mkdir(path, { recursive: true });
}

/** 生成 0.2.4 兼容副本；原作品目录只读，不修改。 */
export async function createRollbackCopy({ projectDir, outDir, now = new Date().toISOString() }) {
  const source = resolve(projectDir);
  const target = resolve(outDir);
  if (source === target) throw new Error('作品目录与兼容副本目录不能相同');
  if (isInside(source, target)) throw new Error('兼容副本不能放在作品目录里面，避免递归复制');
  if (isInside(target, source)) throw new Error('作品目录不能放在兼容副本目录里面');

  const sourceIndexPath = resolve(source, INDEX_REL);
  const sourceText = await readFile(sourceIndexPath, 'utf8');
  let raw;
  try {
    raw = JSON.parse(sourceText);
  } catch (error) {
    throw new Error(`原作品索引不是合法 JSON：${String(error)}`);
  }
  if (raw?.version !== 2 && raw?.version !== 3 && raw?.version !== 4) {
    throw new Error('这个工具只把版本 2/3 的新索引复制成 0.2.4 兼容副本；不会降级原索引');
  }
  const parsed = parseProjectIndex(raw);
  if (!parsed.ok) throw new Error(`原作品索引校验失败：${parsed.errors.join('；')}`);

  await ensureEmptyDirectory(target);
  await cp(source, target, { recursive: true });

  // 旧 0.2.7 工作记录里可能有模型候选等新格式；不让 0.2.4 误读或恢复，但保留在副本里。
  const copiedWork = resolve(target, WORK_REL);
  if (await exists(copiedWork)) {
    const preserved = resolve(target, PRESERVED_WORK_REL);
    if (await exists(preserved)) await rm(preserved, { recursive: true, force: true });
    await rename(copiedWork, preserved);
  }

  const index = parsed.index;
  const v1 = {
    version: 1,
    projectId: index.projectId,
    title: index.title,
    branches: index.branches,
    chapters: index.chapters,
    // 0.2.4 只读旧版 storyState；这是从 v3 记录投影出的当前值，不是删记录后的替代品。
    storyState: index.storyState,
  };
  const v1Path = resolve(target, INDEX_REL);
  await mkdir(dirname(v1Path), { recursive: true });
  await writeFile(v1Path, `${JSON.stringify(v1, null, 2)}\n`, 'utf8');

  const sidecar = {
    format: 'dsh-writing-record-files-v3',
    savedAt: now,
    sourceVersion: raw.version,
    projectId: index.projectId,
    sourceIndexPath: INDEX_REL,
    sourceIndexSha256: sha256(sourceText),
    storyRecords: index.storyRecords,
    knowledgeRecords: index.knowledgeRecords ?? [],
  };
  const sidecarPath = resolve(target, SIDECAR_REL);
  await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8');

  const readmePath = resolve(target, '.writing/ROLLBACK-README.md');
  await writeFile(readmePath, [
    '# 0.2.4 兼容副本（不是正式降级）',
    '',
    `生成时间：${now}`,
    '',
    '这个目录是从 0.2.7 作品复制出来的兼容副本，给 0.2.4 读旧版 v1 索引。',
    '原作品目录和它的 `project.json`、`storyRecords`、`knowledgeRecords`、章节正文都没有被修改。',
    '',
    '## 规则',
    '',
    '- 0.2.4 只能读这里的 `project.json`（version 1）和投影后的 `storyState`，看不到逐条故事记录。',
    '- 完整的 v3 故事记录和人物所知保存在 `.writing/story-records.v3.json`，不要删除或改写。',
    '- 旧 0.2.7 工作记录被移到 `.writing/work-0.2.6-preserved`，不要在 0.2.4 里恢复旧卡。',
    '- 不要把这里的 `project.json` 覆盖回原作品；那会把 v3 索引硬降成 v1，丢掉 `storyRecords`、`knowledgeRecords` 的最新身份与历史。',
    '- 从 0.2.4 回到 0.2.7 时，打开原作品（v3 索引）继续。若在兼容副本里写了新章节，把 Markdown 留在副本或放到原作品正文目录之外作素材；不要把新章预放到原作品正文目录的正式文件名下，否则 0.2.7 采用时会 chapter_file_conflict。回到 0.2.7 后以这段文本作为草稿走采用，让 0.2.6 自己生成正式章文件并为它补记故事记录和人物所知；不要搬 v1 索引。',
    '',
    '本副本用于演练和保底读写，不等于把正式作品降级。',
    '',
  ].join('\n'), 'utf8');

  return {
    outDir: target,
    sourceProjectDir: source,
    v1IndexPath: v1Path,
    sidecarPath,
    readmePath,
    chapterCount: index.chapters.length,
    storyRecordCount: index.storyRecords.length,
    knowledgeRecordCount: (index.knowledgeRecords ?? []).length,
    storyStateCount: index.storyState.length,
    sourceIndexSha256: sidecar.sourceIndexSha256,
  };
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const [projectDir, outDir] = process.argv.slice(2);
  if (!projectDir || !outDir) {
    console.error('用法：node scripts/rollback-to-0.2.4.mjs <作品目录> <兼容副本目录>');
    process.exitCode = 2;
  } else {
    createRollbackCopy({ projectDir, outDir })
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => {
        console.error(String(error?.message ?? error));
        process.exitCode = 1;
      });
  }
}
