// 0.2.40b 内部回归辅助：另一 Node 进程在同一项目、同一动作先提交绑定。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, sessionId, callId, choicePart] = process.argv.slice(2);
if (!root || !sessionId || !callId || !choicePart) throw new Error('usage: bind-compete.mjs <root> <sessionId> <callId> <choicePart>');
const load = file => import(pathToFileURL(resolve('dist', `${file}.js`)).href);
const { createNodeLocalBackend } = await load('adapters/node-local/workspace');
const { WritingService } = await load('application/writing-service');
const backend = createNodeLocalBackend({ root });
let asked = 0;
const service = new WritingService({
  author: {
    async chooseTrialPreviewBind(request) {
      asked += 1;
      const candidate = request.candidates.find(item => item.label.includes(choicePart));
      assert.ok(candidate, `缺少候选：${choicePart} ${JSON.stringify(request.candidates)}`);
      return { kind: 'chosen', candidateKey: candidate.candidateKey };
    },
  },
  clock: backend.clock,
  ids: backend.ids,
  hasher: backend.hasher,
}, { stageTrialOnly: true });
const result = await service.bindStageTrialPreviewSource(
  { sessionId, workspace: backend.workspace },
  { callId },
);
assert.equal(result.ok, true, JSON.stringify(result));
assert.equal(asked, 1);
assert.equal(result.newTrialTaskCreated, true);
console.log(JSON.stringify({
  task: result.trialTaskId,
  previewId: result.source.previewId,
  versionId: result.source.versionId,
  file: result.bindingFile,
}));
