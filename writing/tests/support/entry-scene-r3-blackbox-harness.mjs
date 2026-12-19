/**
 * 全线 03｜R3 独立黑盒辅助夹具（仅本线新增，复用只读的 R2 宿主夹具与 a1a-host）。
 *
 * 只做宿主替身、材料与记录器：所有场景都经普通 apply（普通写作四开关 + entryScene:true）
 * 注册出的真实 writing_entry_scene / writing_opening_trial / writing_trial_progress 工具；
 * 不 import 生产内部模块，不预写许可、进度、选版或正文。
 * 时序控制一律 Promise gate + 事件循环 barrier，不用 sleep。
 * 所有人名、地点、回包均为本文件合成数据。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeStage, tick } from './entry-scene-r2-harness.mjs';

export { makeStage, tick };

/* -------------------------------------------------------------------------- */
/* 通用记录与预检探针                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 记录宿主 agentPresets 的 resolve/readDocument 调用次数：每次原生演员 preflight
 * 都会经 verifyActorPresetComposition 调这两项，用来黑盒核“第二拍零预检”。
 */
export function instrumentPreflight(stage) {
  const presets = stage.host.services.get('agentPresets');
  assert.ok(presets !== undefined && typeof presets.resolve === 'function'
    && typeof presets.readDocument === 'function', '宿主应有 agentPresets 服务');
  const baseResolve = presets.resolve.bind(presets);
  const baseRead = presets.readDocument.bind(presets);
  const probe = { resolve: 0, readDocument: 0 };
  presets.resolve = async id => { probe.resolve += 1; return baseResolve(id); };
  presets.readDocument = async id => { probe.readDocument += 1; return baseRead(id); };
  return probe;
}

/** 所有“新增”事实的黑盒计数：宿主启动、完整 prompt、回包、resolve、作者问答、预检。 */
export function snapshot(stage, probe) {
  return {
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolves: stage.resolveCalls.length,
    asks: stage.asksIds().length,
    preflightResolve: probe?.resolve,
    preflightRead: probe?.readDocument,
  };
}

export function assertSnapshot(stage, probe, expected, label = '') {
  const actual = snapshot(stage, probe);
  for (const key of Object.keys(expected)) {
    assert.equal(actual[key], expected[key],
      `${label} ${key}：期望 ${String(expected[key])}，实为 ${String(actual[key])}（${JSON.stringify(actual)}）`);
  }
  return actual;
}

/** 通过普通入口的申请/授权/预演后，拿到第一拍候选行；断言第一拍确已由宿主启动。 */
export function startCall(stage, actor, index = 0) {
  const list = stage.starts.filter(call => call.actor === actor);
  const found = list[index];
  assert.ok(found !== undefined,
    `应有 ${actor} 的第 ${index + 1} 次 startActivation（实际 ${list.length} 次）`);
  return found;
}

/** 失败回执基础形状：ok:false、安全 code、非空 message。 */
export function assertFailure(value, codes, label = '') {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label} 应返回对象回执：${String(value)}`);
  assert.equal(value.ok, false,
    `${label} 应失败（${codes.join('/')}），实为：${JSON.stringify(value).slice(0, 500)}`);
  assert.ok(codes.includes(value.code),
    `${label} code 应在 ${codes.join('/')}，实为 ${String(value.code)}：${JSON.stringify(value).slice(0, 500)}`);
  assert.equal(typeof value.message, 'string', `${label} 应有可读 message`);
  assert.ok(value.message.length > 0, `${label} message 不得为空`);
  return value;
}

/** 成功回执基础形状：公开 rows、未写正式状态；rehearse/respond 必带 dispatched/dispatch。 */
export function assertSuccess(result, action, label = '') {
  assert.equal(result.ok, true, `${label} 应成功：${JSON.stringify(result).slice(0, 500)}`);
  assert.equal(result.action, action, `${label} action`);
  assert.equal(result.formalStateWritten, false, `${label} 不得写正式状态`);
  assert.ok(Array.isArray(result.rows), `${label} 应有公开 rows 数组`);
  return result;
}

/** 从普通入口 output.render 取作者可见文本（只经公开 render，不读内部字段）。 */
export function renderOf(stage, args, result) {
  return stage.renderEntry(args, result);
}

/** 对给定文本做整串包含检查，返回命中的 token 列表（用于失败诊断）。 */
export function hits(text, tokens) {
  return tokens.filter(token => typeof token === 'string' && text.includes(token));
}

/* -------------------------------------------------------------------------- */
/* A. Markdown 场 + 两个根会话：读源与进度变化交叠                            */
/* -------------------------------------------------------------------------- */

export const A_MD_PATH = '资料/灯下.md';
export const A_MD_TEXT = [
  '# 灯下',
  '',
  '周衡在账房做了十年账。',
  '',
  '灯芯该剪了，他起身去添灯油。',
  '',
].join('\n');
export const A_ACTION = '把账本合上，起身去添灯油。';
export const A_STALE_REPLY = '旧回包不得采用·R3-BB-A';

export function aBrief() {
  return {
    sourcePath: A_MD_PATH,
    owner: '作者口述·灯下对账',
    cutoff: '掌灯之前·账页一',
    at: '霜降夜·一更',
    place: '账房',
    protagonist: '周衡',
    locked: ['主角只能是周衡'],
    reserved: ['周衡的旧名留到下回再说'],
    people: [
      {
        name: '周衡',
        life: [
          { kind: 'history', basis: 'proposal', text: '周衡在账房做了十年账。' },
          { kind: 'doing', basis: 'proposal', text: '周衡正在灯下对账。' },
          { kind: 'unknown', basis: 'unknown', text: '这页旧账为何多出一笔？' },
        ],
      },
    ],
  };
}

/** 建一个普通入口 stage，并在工作区写下作者选定的合成 Markdown。 */
export async function makeMarkdownStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, A_MD_PATH), A_MD_TEXT, 'utf8');
  return stage;
}

/** 走普通 propose：只读许可 → 读 Markdown → 提案确认。返回同一 stage 的真实回执。 */
export async function proposeMarkdown(stage, agent) {
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', aBrief(), agent);
  assert.equal(proposed.ok, true, `Markdown 提案应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  return proposed;
}

/**
 * “resolveCallConfig 完成后暂停随后第一次来源 readText”的确定性 gate。
 * - 包装 llm.resolveCallConfig 背后的 stage.resolveBehavior：其 Promise 完成后置位；
 * - 之后第一次 fs.readText 进入 gate（记录已进入），由测试用真实 remember/forget 提交后放行；
 * - 返回的 readLog 用于断言“确实是在 resolve 完成后的第一次来源读取处暂停”。
 */
export function armReadGateAfterResolve(stage) {
  const fsService = stage.host.services.get('fs');
  assert.ok(fsService !== undefined && typeof fsService.readText === 'function', '宿主应有 fs.readText');
  const originalRead = fsService.readText.bind(fsService);
  const priorResolveBehavior = stage.resolveBehavior;
  const readEntered = Promise.withResolvers();
  const releaseRead = Promise.withResolvers();
  const readLog = [];
  let resolveDone = false;
  let gated = false;
  let released = false;

  stage.resolveBehavior = async (config, signal) => {
    const value = await priorResolveBehavior.call(stage, config, signal);
    resolveDone = true;
    return value;
  };
  fsService.readText = async (target, signal) => {
    const entry = { n: readLog.length + 1, phase: resolveDone ? 'after-resolve' : 'before-resolve', gated: false };
    readLog.push(entry);
    if (resolveDone && !gated) {
      gated = true;
      entry.gated = true;
      readEntered.resolve();
      await releaseRead.promise;
    }
    return originalRead(target, signal);
  };

  return {
    readLog,
    readEntered: readEntered.promise,
    get gated() { return gated; },
    release() {
      if (released) return;
      released = true;
      releaseRead.resolve();
    },
  };
}

/** 在指定 projectDir 内走旧首章路 remember：只用于“另一本书/项目变化”的正例。 */
export async function rememberInProject(stage, agent, projectDir, text = '另一本书的首章试稿：雾还没有散。\n') {
  await mkdir(join(stage.root, projectDir), { recursive: true });
  const prepared = await stage.opening('prepare', { projectDir, chapterTitle: '雾渡', text }, agent);
  assert.equal(prepared.ok, true, `另一项目 prepare 应成功：${JSON.stringify(prepared).slice(0, 500)}`);
  const ref = { projectDir, draftId: prepared.draftId, revision: prepared.revision };
  const reviewed = await stage.opening('review', {
    ...ref, verdict: 'pass', summary: '读完这一版。', findings: [],
  }, agent);
  assert.equal(reviewed.ok, true, `另一项目 review 应成功：${JSON.stringify(reviewed).slice(0, 500)}`);
  const previewed = await stage.opening('preview', ref, agent);
  assert.equal(previewed.ok, true, `另一项目 preview 应成功：${JSON.stringify(previewed).slice(0, 500)}`);
  stage.queue('trial-progress-consent', '记住这本书');
  const remembered = await stage.progress('remember', { projectDir }, agent);
  assert.equal(remembered.ok, true, `另一项目 remember 应成功：${JSON.stringify(remembered).slice(0, 500)}`);
  return remembered;
}

/* -------------------------------------------------------------------------- */
/* B. 保留地点按收件人：三人/四人合成场                                         */
/* -------------------------------------------------------------------------- */

export const B_NAMES = Object.freeze({ jia: '沈砚', yi: '阿蘅', bing: '祁伯', ding: '阿芷' });
/** 作者保留的未公开地点 X：只有丙对甲说出来（甲有 delivery 依据），乙/丁没有。 */
export const B_SECRET = '西跨院枯井旁的砖阶下';
export const B_ACTION = '提灯走出里间';
export const B_SPEECH = '东西藏在西跨院枯井旁的砖阶下，你一人知道就好。';
export const B_PLACE = '里间';

/** blockedName：把 祁伯↔blockedName 的视听都设为 none/false；其余保持默认全见全清。 */
export function bBrief({ blockedName, withDing = false } = {}) {
  const people = [
    {
      name: '沈砚',
      life: [
        { kind: 'history', basis: 'proposal', text: '沈砚在里间守着一盏旧灯。' },
        { kind: 'doing', basis: 'proposal', text: '沈砚正在里间给灯添油。' },
        { kind: 'unknown', basis: 'unknown', text: '这盏灯还能亮多久？' },
      ],
    },
    {
      name: '阿蘅',
      life: [
        { kind: 'history', basis: 'proposal', text: '阿蘅在檐下替人缝补衣裳。' },
        { kind: 'doing', basis: 'proposal', text: '阿蘅正在檐下理线。' },
      ],
    },
    {
      name: '祁伯',
      life: [
        { kind: 'history', basis: 'proposal', text: '祁伯在院里管了多年杂事。' },
        { kind: 'doing', basis: 'proposal', text: '祁伯正在廊下拾柴。' },
      ],
    },
    ...(withDing ? [{
      name: '阿芷',
      life: [
        { kind: 'history', basis: 'proposal', text: '阿芷在廊下晾着药草。' },
        { kind: 'doing', basis: 'proposal', text: '阿芷正在廊下理药。' },
      ],
    }] : []),
  ];
  return {
    owner: '作者口述·里间灯影',
    cutoff: '掌灯之前·里间',
    at: '霜降夜·掌灯后',
    place: B_PLACE,
    protagonist: '沈砚',
    locked: ['主角只能是沈砚'],
    reserved: [B_SECRET],
    people,
    ...(blockedName === undefined ? {} : {
      reach: [
        { from: '祁伯', to: blockedName, sight: false, hearing: 'none' },
        { from: blockedName, to: '祁伯', sight: false, hearing: 'none' },
      ],
    }),
  };
}

/** 合成第一拍：沈砚 提灯走出里间（不含 X）；祁伯 说出 X；其余沉默。 */
export function bActorReply(packet) {
  if (packet.actor === '沈砚') return { outcome: 'act', text: B_ACTION };
  if (packet.actor === '祁伯') return { outcome: 'speak', text: B_SPEECH };
  return { outcome: 'silent', text: '' };
}

/** 三人（或四人）第一拍：普通 propose→作者确认→rehearse；返回甲/丙候选行与 stage。 */
export async function bFirstBeat(t, { blockedName, withDing = false } = {}) {
  const stage = await makeStage(t);
  const probe = instrumentPreflight(stage);
  stage.actorReply = async packet => bActorReply(packet);
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', bBrief({ blockedName, withDing }), stage.agent('s1'));
  assert.equal(proposed.ok, true, `保留地点场 propose 应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, stage.agent('s1'));
  assertSuccess(first, 'rehearse', '保留地点场第一拍');
  assert.equal(stage.starts.length, withDing ? 4 : 3, '第一拍每人各一次 startActivation');
  const rowJia = first.rows.find(row => row.actor === '沈砚');
  const rowBing = first.rows.find(row => row.actor === '祁伯');
  assert.ok(rowJia !== undefined && typeof rowJia.ref === 'string', '沈砚应有第一拍候选 ref');
  assert.ok(rowBing !== undefined && typeof rowBing.ref === 'string', '祁伯应有第一拍候选 ref');
  assert.equal(rowJia.text, B_ACTION, '甲已选动作文本是“提灯走出里间”，不含 X');
  assert.equal(rowJia.text.includes(B_SECRET), false);
  // 第一拍所有人请求（含完整 prompt）都不得先出现保留地点 X。
  for (const call of stage.starts) {
    assert.equal(call.prompt.includes(B_SECRET), false,
      `第一拍 ${call.actor} 的完整 prompt 不得含保留地点 X`);
  }
  return { stage, probe, proposed, first, rowJia, rowBing };
}

/* -------------------------------------------------------------------------- */
/* C. noticedBy 工具说明与四输入：两人合成场                                    */
/* -------------------------------------------------------------------------- */

export const C_NAMES = Object.freeze({ jia: '谢临', yi: '温禾' });
export const C_ACTION_FULL = '把灯搁在案上，推门走到廊下。';
export const C_ACTION_START = '把灯搁在案上';
export const C_LOCATION = '廊下';
export const C_DOING = '站在廊下看雨';
export const C_SPEAK = '灯就搁在案上了。';

export function cBrief() {
  return {
    owner: '作者口述·灯下停笔',
    cutoff: '初更前·手稿',
    at: '立冬夜·初更',
    place: '内堂',
    protagonist: '谢临',
    locked: ['主角只能是谢临'],
    reserved: ['谢临的旧名留到下回'],
    people: [
      {
        name: '谢临',
        life: [
          { kind: 'history', basis: 'proposal', text: '谢临在县学抄了六年旧文书。' },
          { kind: 'doing', basis: 'proposal', text: '谢临正在灯下抄一页旧信。' },
        ],
      },
      {
        name: '温禾',
        life: [
          { kind: 'history', basis: 'proposal', text: '温禾在渡口替人缝补衣裳。' },
          { kind: 'doing', basis: 'proposal', text: '温禾正在里间整理针线。' },
        ],
      },
    ],
  };
}

/** 一轮 C 场景的第一拍：谢临默认 act 全动作（可传 speak 用于“只听”条件），温禾沉默。 */
export async function cFirstBeat(stage, agentId, jiaReply = { outcome: 'act', text: C_ACTION_FULL }) {
  const agent = stage.agent(agentId);
  stage.actorReply = async packet => (packet.actor === '谢临'
    ? jiaReply
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.entry('propose', cBrief(), agent);
  assert.equal(proposed.ok, true, `noticedBy 场 propose 应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.entry('rehearse', {}, agent);
  assertSuccess(first, 'rehearse', 'noticedBy 场第一拍');
  const rowJia = first.rows.find(row => row.actor === '谢临');
  assert.ok(rowJia !== undefined && typeof rowJia.ref === 'string', '谢临应有第一拍候选 ref');
  return { agent, proposed, first, rowJia };
}
