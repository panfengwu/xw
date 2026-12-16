// 0.2.41 独立进程只读辅助：只凭绑定号和角色名读取绑定版按人说听。
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, trialTaskId, actor, projectDir] = process.argv.slice(2);
if (!root || !trialTaskId || !actor) throw new Error('usage: read-actor-speech.mjs <root> <trialTaskId> <actor> [projectDir]');
const load = file => import(pathToFileURL(resolve('dist', `${file}.js`)).href);
const { createNodeLocalBackend } = await load('adapters/node-local/workspace');
const { WritingService } = await load('application/writing-service');
const backend = createNodeLocalBackend({ root });
const service = new WritingService({
  author: {},
  clock: backend.clock,
  ids: backend.ids,
  hasher: backend.hasher,
}, { stageTrialOnly: true });
const result = await service.readStageTrialActorSpeech(
  { sessionId: 'independent-actor-reader', workspace: backend.workspace },
  { trialTaskId, actor, ...(projectDir === undefined ? {} : { projectDir }) },
);
console.log(JSON.stringify(result));
