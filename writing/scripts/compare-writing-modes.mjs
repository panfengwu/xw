/**
 * 同题同接点的两种入口对照（开发脚本，不随包发布）。
 *
 * 入口 A：只有主写手（默认配置，没有演员工具）。
 * 入口 B：显式开启演员阶段；演员只交候选，正文仍由主写手冻结。
 *
 * 这是夹具内的工程对照：证明两种入口都能停在同版试读，且正式索引/正文只有原流程改动。
 * 它不调用模型，不比较文笔，也不代表真实演员的文学效果。
 *
 * 用法：node scripts/compare-writing-modes.mjs [--json]
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createActorTool } from '../dist/adapters/desktop/actor-tools.js';
import { createFakeDshHost } from '../tests/support/fake-dsh-host.mjs';
import { createFakeActorRuntime } from '../tests/support/fake-actor-runtime.mjs';
import { createFixture } from '../tests/support/fixtures.mjs';

const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const DRAFT = '（测试占位·主写手稿）他把空桶往脚边一放。';

async function previewThroughService(fixture, begun) {
  const frozen = await fixture.service.freezeDraft(fixture.ctx, { continuationId: begun.continuationId, text: DRAFT });
  if (frozen.ok !== true) throw new Error(JSON.stringify(frozen));
  const reviewed = await fixture.service.reviewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, verdict: 'pass', summary: '测试占位回读。', findings: [],
  });
  if (reviewed.ok !== true) throw new Error(JSON.stringify(reviewed));
  const preview = await fixture.service.previewDraft(fixture.ctx, {
    continuationId: begun.continuationId, draftId: frozen.draftId, chapterTitle: '接戏',
  });
  if (preview.ok !== true) throw new Error(JSON.stringify(preview));
  return preview;
}

async function run() {
  const fixture = await createFixture({
    title: '写作模式对照·测试占位',
    branches: [{ id: 'main', title: '正文', dir: '正文', chapters: { '第001章-起点.md': '（测试占位）渡口起了风。' } }],
  });
  try {
    const begun = await fixture.service.begin(fixture.ctx, {});
    if (begun.ok !== true) throw new Error(JSON.stringify(begun));
    const indexBefore = await sha(join(fixture.root, '.writing', 'project.json'));

    const hostOff = createFakeDshHost({ root: fixture.root });
    apply(hostOff.ctx);
    const offTools = [...hostOff.registered.keys()].sort();
    const previewOff = await previewThroughService(fixture, begun);

    const hostOn = createFakeDshHost({ root: fixture.root });
    const runtime = createFakeActorRuntime({ responses: {
      冯老六: [{ outcome: 'speak', text: '“鞋是新的。”', privateNote: '只给写手的顾虑' }],
      阿满: [{ outcome: 'silent', text: '' }],
    } });
    const actor = createActorTool({
      ctx: hostOn.ctx,
      actorPreset: 'writing-character-actor',
      ensurePreset: async () => ({ ok: true }),
      maxConcurrent: 3,
      timeoutMs: 5000,
      maxBeats: 2,
      createRuntime: () => runtime,
    });
    const exec = hostOn.exec({ id: fixture.ctx.sessionId, session: { id: fixture.ctx.sessionId, header: { cwd: fixture.root } } });
    const opened = await actor.tool.execute({
      action: 'open', continuationId: begun.continuationId,
      scene: { location: '渡口', participants: [{ holder: '冯老六', feedback: 'now' }, { holder: '阿满', feedback: 'now' }] },
    }, exec);
    if (opened.ok !== true) throw new Error(JSON.stringify(opened));
    const dispatched = await actor.tool.execute({ action: 'dispatch', sceneId: opened.scene.sceneId }, exec);
    if (dispatched.ok !== true) throw new Error(JSON.stringify(dispatched));
    const first = dispatched.rows.find(row => row.status === 'candidate')?.candidate;
    await actor.tool.execute({ action: 'select', sceneId: opened.scene.sceneId, candidateIds: [first.candidateId] }, exec);
    const beforeReadback = runtime.calls.length;
    await fixture.service.readDraft(fixture.ctx, { continuationId: begun.continuationId, draftId: 'missing' });
    const previewOn = await previewThroughService(fixture, begun);
    const indexAfter = await sha(join(fixture.root, '.writing', 'project.json'));
    const evidence = await actor.tool.execute({ action: 'evidence', sceneId: opened.scene.sceneId }, exec);
    actor.dispose();

    const report = {
      mode: 'fixture-comparison',
      note: '夹具内同题对照；不调用模型，不代表真实演员的文学效果。',
      off: {
        actorToolRegistered: offTools.includes('writing_actor_stage'),
        tools: offTools.length,
        previewSha256: previewOff.draftTextSha256,
        actorRequests: 0,
      },
      on: {
        actorToolRegistered: true,
        actorRequests: runtime.calls.length,
        requestsAtReadback: beforeReadback,
        previewSha256: previewOn.draftTextSha256,
        evidenceVerified: evidence.ok === true && evidence.evidence.every(item => item.requestVerified === true),
        toolSurfaces: evidence.ok === true ? evidence.evidence.map(item => item.toolNames) : [],
      },
      sameDraftText: previewOff.text === previewOn.text,
      formalIndexUnchanged: indexBefore === indexAfter,
      stateWritten: previewOn.formalStateWritten === false,
    };
    const ok = report.off.actorToolRegistered === false
      && report.sameDraftText === true
      && report.formalIndexUnchanged === true
      && report.stateWritten === true
      && report.on.requestsAtReadback === report.on.actorRequests
      && report.on.evidenceVerified === true;
    if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
    else {
      console.log('同题同接点两种入口（夹具内，不是文学对照）');
      console.log(`A 旧主写手独写：演员工具=${report.off.actorToolRegistered ? '有' : '无'}，工具 ${report.off.tools} 个，演员请求 ${report.off.actorRequests} 次，试读哈希 ${report.off.previewSha256}`);
      console.log(`B 新演员参与：演员请求 ${report.on.actorRequests} 次，只读回读后仍 ${report.on.requestsAtReadback} 次；试读哈希 ${report.on.previewSha256}`);
      console.log(`两份试读正文相同：${report.sameDraftText ? '是' : '否'}；正式索引未变：${report.formalIndexUnchanged ? '是' : '否'}；未写正式状态：${report.stateWritten ? '是' : '否'}`);
      console.log(`每位演员证据已核对：${report.on.evidenceVerified ? '是' : '否'}；工具面：${JSON.stringify(report.on.toolSurfaces)}`);
      console.log('真实模型/文学对照仍待作者与 Codex 按交付文档另行验证。');
    }
    if (!ok) process.exitCode = 1;
  } finally {
    await fixture.cleanup();
  }
}

await run();
