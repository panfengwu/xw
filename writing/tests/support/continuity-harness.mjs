/**
 * T 独立黑盒支撑：只复用生产 `apply`、注册定义（schema/execute/render/presentationMeta）、
 * 已提交事件投影与旧 `tests/support/a1a-host.mjs` 宿主机替身。
 *
 * 不 import A/B/C/D 任何新内部实现；不预写选版、许可、进度或期望正文。
 * 作者问题只由测试按题面脚本化回答；替身只做通用存储表、通用事件投影与单选转达。
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { apply } from '../../dist/adapters/desktop/plugin.js';
import { createA1aBackend, createA1aHost } from './a1a-host.mjs';

export const O = 'writing_opening_trial';
export const P = 'writing_trial_progress';
export const C = 'writing_trial_chapter';

/** 普通写作四开关；与公开入口核对的普通预设一致。 */
export const NORMAL = Object.freeze({
  openingTrial: true,
  trialProgress: true,
  trialChapter: true,
  formalCard: true,
  omitTools: ['writing_adopt'],
});

export const HARNESS_PATH = fileURLToPath(import.meta.url);
export const EVENT_KEY = 'f02.entry.observedEvents';
export const QUESTIONS = Object.freeze({
  consent: 'trial-progress-consent',
  pick: 'trial-chapter-pick',
  forget: 'trial-progress-forget',
  formal: 'trial-chapter-formal',
  source: 'trial-chapter-source',
  actors: 'trial-chapter-actors',
});
export const ANSWERS = Object.freeze({
  remember: '记住这本书',
  trialOnly: '仅本次试读',
  forget: '清除本书进度',
  cancel: '取消',
  bind: '绑定本书资料',
  fromFormal: '从这里试读',
  allowActors: '允许本场试演',
});

export function sha(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * 自造的合成试读场景（与编号场景同形）。测试不读任务附件，也不依赖任务目录存在。
 * 只有 B 的公开 writer 字段可外露；这里的数据不是任何真实作者资料。
 */
export const SAMPLE_SCENE = {
  format: 1,
  atlas: {
    places: ['X', 'Y', 'Z'],
    roads: [
      { id: 'R1', from: 'X', to: 'Y', days: 2, open: 0, close: 120000 },
      { id: 'R2', from: 'Y', to: 'Z', days: 1, open: 0, close: 120000 },
      { id: 'R3', from: 'X', to: 'Z', days: 8, open: 0, close: 120000 },
    ],
  },
  past: {
    through: 108000,
    initial: { cycles: 0, openings: 0 },
    rules: [
      { id: 'R_BASE', key: 'cycles', delta: 1, first: 360, last: 108000, every: 360, place: 'Z', text: 'CYCLE' },
      {
        id: 'R_GAIN', key: 'openings', delta: 1, first: 360, last: 108000, every: 360,
        place: 'Z', text: 'GAIN', when: { key: 'cycles', min: 297 },
      },
    ],
    facts: [
      { id: 'E1', at: 107996, place: 'X', text: 'PRIVATE_PUBLIC_FRAGMENT EXTRA', readerAt: null },
      { id: 'E2', at: 107999, place: 'Z', text: 'READER_ONLY', readerAt: 108000 },
      { id: 'E3', at: 108001, place: 'Z', text: 'FUTURE', readerAt: null },
      { id: 'E4', at: 108000, place: 'Z', text: 'LOCAL_VISIBLE_02', readerAt: null },
    ],
    notices: [
      { id: 'N1', fact: 'E1', holder: 'P01', to: 'Z', depart: 107996, received: 108000, fragment: 'PUBLIC_FRAGMENT' },
    ],
  },
  cast: [
    {
      id: 'P01', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P01-F', at: 107920, kind: 'feeling', text: 'OWN_P01' },
        { id: 'P01-G', at: 108002, kind: 'plan', text: 'NOT_YET_P01' },
      ],
    },
    {
      id: 'P02', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P02-F', at: 107920, kind: 'feeling', text: 'OWN_P02' },
        { id: 'P02-G', at: 108002, kind: 'plan', text: 'NOT_YET_P02' },
      ],
    },
    {
      id: 'P03', born: 99000,
      stays: [{ place: 'Z', start: 99000, end: 108010 }],
      details: [
        { id: 'P03-F', at: 107920, kind: 'feeling', text: 'OWN_P03' },
        { id: 'P03-G', at: 108002, kind: 'plan', text: 'NOT_YET_P03' },
      ],
    },
  ],
  author: {
    protagonist: 'P01',
    locked: ['LOCAL', 'MERCHANT', 'MIXED_MOTIVES'],
    delegated: ['RANK'],
    reserved: ['QUESTION_HEIR'],
  },
  exchange: {
    through: 108000,
    place: 'Z',
    people: ['P01', 'P02', 'P03'],
    reach: [
      { from: 'P01', to: 'P02', sight: true, hearing: 'clear' },
      { from: 'P01', to: 'P03', sight: false, hearing: 'partial' },
    ],
  },
};

export async function writeScene(fx) {
  const path = join(fx.root, '试读场景.json');
  await writeFile(path, `${JSON.stringify(SAMPLE_SCENE)}\n`, 'utf8');
  return path;
}

export function failureOf(result) {
  return result !== null && typeof result === 'object' && result.ok === false;
}

/** 业务失败只能回 {ok:false,code,message}，不带路径、正文、材料或异常细节。 */
export function assertSafeFailure(result, code) {
  assert.equal(failureOf(result), true, `应为业务失败：${JSON.stringify(result)}`);
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok']);
  assert.equal(typeof result.code, 'string');
  assert.match(result.code, /^trial_progress_/u);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  if (code !== undefined) assert.equal(result.code, code);
  return result;
}

/** 非法参数允许安全抛错，其余应回安全的业务失败。 */
export function rejected(outcome) {
  if (outcome !== null && typeof outcome === 'object' && outcome.threw === true) return true;
  return failureOf(outcome) && Object.keys(outcome).sort().join(',') === 'code,message,ok';
}

export async function attempt(fn) {
  try {
    return await fn();
  } catch (error) {
    return { threw: true, name: error?.name ?? 'Error', message: String(error?.message ?? error) };
  }
}

export function optionLabels(question) {
  const options = question?.options;
  assert.ok(Array.isArray(options), '作者问题应有 options 数组');
  return options.map(option => typeof option === 'string' ? option : option?.label);
}

/** 按测试脚本从本轮题面里选唯一 label；不接受编号或隐藏来源。 */
export function pickLabel(question, match) {
  const labels = optionLabels(question);
  let hits;
  if (typeof match === 'string') hits = labels.filter(label => label === match);
  else if (match instanceof RegExp) hits = labels.filter(label => match.test(label));
  else {
    assert.equal(typeof match, 'function');
    hits = labels.filter((label, index) => match(label, question.options[index], question));
  }
  assert.equal(hits.length, 1, `应恰好命中一个选项，实际 ${JSON.stringify(hits)}；题面 ${JSON.stringify(labels)}`);
  return hits[0];
}

function observerDefinition() {
  return {
    key: EVENT_KEY,
    init: () => ({ events: [] }),
    apply: (state, event) => ({ events: [...state.events, event] }),
    wire: { view: state => state.events },
  };
}

/**
 * 一个临时书位：空白工作区 + a1a 替身后端 + 普通四开关的真实 apply。
 * restart 只重建宿主（存储与工作区登记留在同一后端的真实替身表里）。
 */
export async function createBook(t, options = {}) {
  const config = options.config ?? NORMAL;
  const root = await mkdtemp(join(tmpdir(), 'f02-entry-'));
  const backend = createA1aBackend();
  const hosts = [];
  const fx = { root, backend, hosts, config, session: 's1', first: null };

  const newHost = cfg => {
    const host = createA1aHost({ root, backend });
    apply(host.ctx, cfg);
    host.services.get('sessionProjections').register(observerDefinition());
    hosts.push(host);
    return host;
  };
  fx.newHost = newHost;
  fx.host = newHost(config);
  fx.restart = () => {
    fx.host = newHost(config);
    return fx.host;
  };

  fx.agent = (id = fx.session, cwd = fx.root) => fx.host.agent(id, cwd);
  fx.call = (name, args, agent) => fx.host.call(name, args, agent);
  fx.chapter = (action, args = {}, agent) => fx.host.call(C, { action, ...args }, agent);
  fx.progress = (action, args = {}, agent) => fx.host.call(P, { action, ...args }, agent);
  fx.opening = (action, args = {}, agent) => fx.host.call(O, { action, ...args }, agent);

  fx.events = (sessionId = fx.session) => {
    const registry = fx.host.services.get('sessionProjections');
    const got = registry.getProjections({ id: sessionId }, [EVENT_KEY]);
    return got.snapshot.values[EVENT_KEY] ?? [];
  };

  fx.viewOf = (key, sessionId = fx.session) => {
    const registry = fx.host.services.get('sessionProjections');
    const got = registry.getProjections({ id: sessionId }, [key]);
    return got.snapshot.values[key];
  };

  fx.turnOf = (sessionId = fx.session) => {
    const events = fx.events(sessionId);
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if ((event.type === 'tool/call' || event.type === 'tool/result')
        && event.data !== null && typeof event.data === 'object' && typeof event.data.turn === 'number') {
        return event.data.turn;
      }
    }
    return 1;
  };

  fx.chapterCards = (sessionId = fx.session) => {
    const view = fx.viewOf('writingChapterTrial', sessionId);
    const byTurn = view !== null && typeof view === 'object' ? view.byTurn : undefined;
    if (byTurn === null || typeof byTurn !== 'object') return [];
    const rows = byTurn[String(fx.turnOf(sessionId))];
    return Array.isArray(rows) ? rows : [];
  };

  /** 已提交的原生 tool/call 与 tool/result 对（含 presentationMeta），供黑盒核验投影来源。 */
  fx.trace = (sessionId = fx.session) => {
    const events = fx.events(sessionId);
    const calls = new Map();
    const out = [];
    for (const event of events) {
      const data = event.data ?? {};
      if (event.type === 'tool/call') {
        let args;
        try { args = JSON.parse(data.arguments); } catch { args = undefined; }
        calls.set(data.callId, { callId: data.callId, name: data.name, args, turn: data.turn, step: data.step });
      } else if (event.type === 'tool/result') {
        const callId = data.message?.toolCallId;
        const call = calls.get(callId);
        if (call !== undefined) {
          out.push({
            ...call,
            isError: data.message?.isError === true,
            content: data.message?.content,
            meta: data.meta,
            turn: data.turn,
            step: data.step,
          });
        }
      }
    }
    return out;
  };

  fx.render = (name, action, value) => {
    const definition = fx.host.registered.get(name);
    assert.ok(definition, `工具应已注册：${name}`);
    const blocks = definition.output.render({ action }, value);
    assert.ok(Array.isArray(blocks), 'output.render 应返回内容块数组');
    return blocks.map(block => block !== null && typeof block === 'object' && typeof block.text === 'string' ? block.text : '').join('');
  };

  fx.answer = (questionId, match) => {
    fx.host.answer(request => {
      assert.equal(request.questions.length, 1, '一次作者提问只应有一个题号');
      const question = request.questions[0];
      assert.equal(question.id, questionId);
      return { selected: [pickLabel(question, match)] };
    });
  };
  fx.answerRaw = value => fx.host.answer(value);
  fx.clearAnswers = () => { fx.host.answerQueue.length = 0; };

  t.after(async () => {
    try { await hosts.at(-1)?.dispose(); } catch { /* 清理失败不掩盖测试结果 */ }
  });
  return fx;
}

/** 真实走完首章 prepare → review pass → preview → 作者同意 remember → resume。 */
export async function rememberFirst(fx, options = {}) {
  const text = options.text ?? fx.first;
  assert.equal(typeof text, 'string');
  const chapterTitle = options.chapterTitle ?? '试读一';
  const draft = await fx.opening('prepare', { chapterTitle, text });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  assert.equal(draft.revision, sha(text));
  assert.equal(draft.text, text);
  const ref = { draftId: draft.draftId, revision: draft.revision };
  const reviewed = await fx.opening('review', { ...ref, verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [] });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.opening('preview', ref);
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.text, text);
  fx.answer(QUESTIONS.consent, ANSWERS.remember);
  const remembered = await fx.progress('remember');
  assert.equal(remembered.ok, true, JSON.stringify(remembered));
  const resumed = await fx.progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.text, text);
  assert.equal(resumed.revision, sha(text));
  return { draft, ref, resumed };
}

/** freeze → read → review pass → preview，返回可直接选用的候选。 */
export async function previewReady(fx, options) {
  const { chapterTitle, text } = options;
  assert.equal(typeof chapterTitle, 'string');
  assert.equal(typeof text, 'string');
  const frozen = await fx.chapter('freeze', { chapterTitle, text });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.text, text.replace(/\r\n?/gu, '\n'));
  assert.equal(frozen.revision, sha(frozen.text));
  const read = await fx.chapter('read', { draftId: frozen.draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, frozen.text);
  assert.equal(read.revision, frozen.revision);
  const reviewed = await fx.chapter('review', {
    draftId: frozen.draftId, verdict: 'pass', summary: '已与这一版原文逐字核对。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await fx.chapter('preview', { draftId: frozen.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.draftId, frozen.draftId);
  assert.equal(shown.revision, frozen.revision);
  assert.equal(shown.text, frozen.text);
  assert.equal(shown.chapterTitle, chapterTitle);
  return { ...frozen, shown };
}

/** 通用存储替身表的可携带快照：只有真实替身后端（进度域 + 工作区登记），没有正文答案通道。 */
export function serializeTable(backend) {
  const domains = {};
  for (const [name, rows] of backend.domains.entries()) {
    const entries = [...rows.entries()].sort(([left], [right]) => left.localeCompare(right));
    domains[name] = Object.fromEntries(entries.map(([key, row]) => [key, structuredClone(row)]));
  }
  const workspaces = {};
  for (const [key, entry] of [...backend.workspaces.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    workspaces[key] = structuredClone(entry);
  }
  return { format: 'f02-continuity-table-1', domains, workspaces };
}

export function backendFromTable(table) {
  assert.equal(table?.format, 'f02-continuity-table-1');
  const backend = createA1aBackend();
  for (const [name, rows] of Object.entries(table.domains ?? {})) {
    for (const [key, row] of Object.entries(rows)) backend.rowsOf(name).set(key, structuredClone(row));
  }
  for (const [key, entry] of Object.entries(table.workspaces ?? {})) {
    backend.workspaces.set(key, structuredClone(entry));
  }
  return backend;
}

export async function writeTable(file, backend) {
  await writeFile(file, `${JSON.stringify(serializeTable(backend), null, 2)}\n`, 'utf8');
}

export async function readTable(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

export function safeChildEnvironment() {
  const keep = [
    'PATH', 'Path', 'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'COMSPEC', 'SYSTEMDRIVE',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LOCALAPPDATA',
  ];
  const env = {};
  for (const key of keep) if (process.env[key] !== undefined) env[key] = process.env[key];
  env.TEMP = tmpdir();
  env.TMP = tmpdir();
  env.TMPDIR = tmpdir();
  env.NO_COLOR = '1';
  return env;
}

function pickScripted(question, match) {
  const labels = optionLabels(question);
  const hits = labels.filter(label => match(label, question));
  assert.equal(hits.length, 1, `子进程脚本单选应恰好命中一项：${JSON.stringify(hits)}`);
  return hits[0];
}

async function freshContinue(workspace, tableFile) {
  const table = await readTable(tableFile);
  const backend = backendFromTable(table);
  const host = createA1aHost({ root: workspace, backend });
  apply(host.ctx, NORMAL);
  host.services.get('sessionProjections').register(observerDefinition());

  const sessionId = 'fresh-session-02';
  const agent = host.agent(sessionId, workspace);
  const call = (name, args) => host.call(name, args, agent);
  const chapter = (action, args = {}) => call(C, { action, ...args });
  const progress = action => call(P, { action });

  const eventsBefore = () => {
    const registry = host.services.get('sessionProjections');
    return registry.getProjections({ id: sessionId }, [EVENT_KEY]).snapshot.values[EVENT_KEY] ?? [];
  };
  const viewBefore = () => {
    const registry = host.services.get('sessionProjections');
    return registry.getProjections({ id: sessionId }, ['writingChapterTrial']).snapshot.values.writingChapterTrial;
  };
  const render = (name, action, value) => {
    const definition = host.registered.get(name);
    return (definition.output.render({ action }, value) ?? []).map(block => block.text ?? '').join('');
  };

  const initial = { events: eventsBefore().length, view: viewBefore(), chapterRegistered: host.registered.has(C) };
  const resumed = await progress('resume');
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  const started = await chapter('start');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.order, 2);
  assert.equal(started.nextOrder, 3);
  assert.equal(started.text, resumed.text);
  assert.equal(started.revision, resumed.revision);
  assert.equal(started.material, null);
  assert.equal(render(C, 'start', started).includes(started.text), true);
  assert.equal(render(P, 'resume', resumed).includes(resumed.text), true);

  const third = `乙_B03_${randomUUID()}。\n\nC-END。\n`;
  const frozen = await chapter('freeze', { chapterTitle: '续三-新进程', text: third });
  assert.equal(frozen.ok, true, JSON.stringify(frozen));
  assert.equal(frozen.text, third);
  const read = await chapter('read', { draftId: frozen.draftId });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.text, third);
  const reviewed = await chapter('review', {
    draftId: frozen.draftId, verdict: 'pass', summary: '新进程沿乙核对三章。', findings: [],
  });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  const shown = await chapter('preview', { draftId: frozen.draftId });
  assert.equal(shown.ok, true, JSON.stringify(shown));
  assert.equal(shown.order, 3);
  assert.equal(shown.text, third);
  assert.equal(shown.revision, frozen.revision);

  const viewAfterPreview = viewBefore();
  const cards = viewAfterPreview?.byTurn?.['1'] ?? [];
  const card = cards.find(row => row.draftId === frozen.draftId);
  assert.ok(card !== undefined, '新进程应看到已提交的续章原文卡');
  assert.equal(card.text, third);
  assert.equal(card.order, 3);

  host.answer(request => {
    const question = request.questions[0];
    assert.equal(question.id, QUESTIONS.pick);
    return { selected: [pickScripted(question, (label, q) => label.includes('续三-新进程') && label.includes('乙_B03'))] };
  });
  const chosen = await chapter('choose');
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(chosen.order, 3);
  assert.equal(chosen.revision, frozen.revision);
  const afterChoose = await progress('resume');
  assert.equal(afterChoose.ok, true, JSON.stringify(afterChoose));
  assert.equal(afterChoose.text, third);
  const nextStart = await chapter('start');
  assert.equal(nextStart.ok, true, JSON.stringify(nextStart));
  assert.equal(nextStart.order, 3);
  assert.equal(nextStart.nextOrder, 4);
  assert.equal(nextStart.text, third);

  await writeTable(tableFile, backend);
  const { readdir } = await import('node:fs/promises');
  const workspaceEntries = await readdir(workspace);
  return {
    sessionId,
    initial,
    resumed: { ok: resumed.ok, text: resumed.text, revision: resumed.revision, chapterTitle: resumed.chapterTitle },
    started: {
      ok: started.ok, order: started.order, nextOrder: started.nextOrder, text: started.text,
      revision: started.revision, chapterTitle: started.chapterTitle, material: started.material,
    },
    frozen: { draftId: frozen.draftId, revision: frozen.revision, text: frozen.text },
    shown: { order: shown.order, draftId: shown.draftId, revision: shown.revision, text: shown.text },
    card: { callId: card.callId, draftId: card.draftId, order: card.order, chapterTitle: card.chapterTitle, text: card.text, revision: card.revision },
    chosen: { order: chosen.order, chapterTitle: chosen.chapterTitle, revision: chosen.revision },
    afterChoose: { text: afterChoose.text, revision: afterChoose.revision },
    nextStart: { order: nextStart.order, nextOrder: nextStart.nextOrder, text: nextStart.text },
    workspaceEntries,
  };
}

const invokedDirectly = process.argv[1] !== undefined
  && pathToFileURL(resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase();

if (invokedDirectly && process.argv[2] === '--fresh-continue') {
  try {
    const out = await freshContinue(process.argv[3], process.argv[4]);
    process.stdout.write(`F02_CHILD_JSON ${JSON.stringify(out)}\n`);
  } catch (error) {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  }
}
