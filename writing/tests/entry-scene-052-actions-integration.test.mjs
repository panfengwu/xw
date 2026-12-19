/**
 * 0.2.52 同一入口第二次返修｜主控集成（lead）：
 * 四动作共用一份人物参数声明的稀疏 / 全字段两路必须同时满足登记声明与真实执行。
 *
 * 只在普通写作 apply（普通四开关 + entryScene:true）注册出的真实 writing_entry_scene
 * 上用合成材料执行；材料、人名、回包全部是本文件自造的台账短句，不是作品正文。
 *
 * 覆盖：
 *  - 052-AI1：propose→rehearse→respond→discard，稀疏（未用字段省略，people 省略）与全字段
 *    （15 键齐全、projectDir='.'、people=[]）两路逐段对照；每步先过真实 tool.parameters
 *    的登记声明，再实际执行；比对资料选择/提案 detail、briefId、逐人 packet/prompt、
 *    两拍回执、retainable、dispatch、render 与空 life。
 *  - 052-AI2：登记声明与模型可见说明（people 只属 propose 1–8 人；后三动作省略或精确 []、
 *    不得带人改名单），以及 propose 边界 / 有人的空 life 仍合法。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ENTRY,
  makeStage,
  singleQuestion,
  labelsOf,
  READ_CONFIRM,
  BRIEF_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 合成材料                                                                    */
/* -------------------------------------------------------------------------- */

const NAMES = Object.freeze(['甲一', '乙二', '丙三']);
const MD_PATH = '资料/合成动作复核-052.md';
const OWNER = '作者口述·合成动作复核052';
const CUTOFF = '入场前·合成动作复核';
const AT = '合成时点·二更';
const PLACE = '合成场地·南渡口';
const LOCKED = Object.freeze(['主角只能是甲一']);
const RESERVED = Object.freeze(['丙三的旧木牌留到下一场再说明']);

const LIFE = Object.freeze({
  甲一: [
    { kind: 'history', basis: 'fixed', text: '甲一在合成动作复核台账第01行记下南渡口的旧锚链。' },
    { kind: 'doing', basis: 'proposal', text: '甲一入场前正把合成动作复核用的麻绳盘好。' },
  ],
  乙二: [
    { kind: 'feeling', basis: 'fixed', text: '乙二在合成动作复核台账第05行记下二更前的潮位。' },
  ],
  丙三: [],
});

const MD_TEXT = [
  '# 合成动作复核台账（离线测试自造，不是作品正文）',
  '',
  ...NAMES.flatMap(name => LIFE[name].map(item => `- ${item.text}`)),
  '',
].join('\n');

/** 全字段 life 的 9 个跨类中性占位（沿用上一轮已核的 debt/debtor 新配对）。 */
const FULL_NEUTRAL = Object.freeze({
  heard: 'whole',
  origin: 'unknown',
  sourceKnown: false,
  meaningKnown: false,
  belief: 'unknown',
  debtKind: 'debt',
  role: 'debtor',
  counterparty: '',
  status: 'open',
});

function peopleFor(shape) {
  return NAMES.map(name => ({
    name,
    life: LIFE[name].map(item => {
      const base = { kind: item.kind, text: item.text, basis: item.basis };
      if (shape === 'sparse') {
        return { ...base, ...(item.basis === 'fixed' ? { quote: item.text } : {}) };
      }
      return { ...base, quote: item.basis === 'fixed' ? item.text : '', ...FULL_NEUTRAL };
    }),
  }));
}

const ENVELOPE_EMPTY = Object.freeze({
  projectDir: '.', sourcePath: '', owner: '', cutoff: '', at: '', place: '', protagonist: '',
  locked: [], reserved: [], people: [], reach: [], selected: [], deliveries: [], changes: [],
});

function fullEnvelope(action, applicable = {}) {
  return { action, ...structuredClone(ENVELOPE_EMPTY), ...applicable };
}

const PROPOSE_FIELDS = Object.freeze({
  sourcePath: MD_PATH,
  owner: OWNER,
  cutoff: CUTOFF,
  at: AT,
  place: PLACE,
  protagonist: NAMES[0],
  locked: [...LOCKED],
  reserved: [...RESERVED],
});

const FIRST_REPLIES = Object.freeze({
  甲一: { outcome: 'act', text: '把南渡口的号灯移到门边。' },
  乙二: { outcome: 'speak', text: '这盏灯留到二更再添油。' },
  丙三: { outcome: 'silent', text: '' },
});
const SECOND_REPLIES = Object.freeze({
  甲一: { outcome: 'act', text: '把合成动作复核台账合上，退半步站定。' },
  乙二: { outcome: 'speak', text: '二更前我会把灯添满。' },
  丙三: { outcome: 'silent', text: '' },
});

function syntheticReplies() {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    return (n === 1 ? FIRST_REPLIES : SECOND_REPLIES)[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

/* -------------------------------------------------------------------------- */
/* 自写 JSON Schema 子集校验器：按登记声明先判合规，再实际执行                  */
/* -------------------------------------------------------------------------- */

function validateAgainstSchema(schema, value, path = '$') {
  const errors = [];
  if (schema === null || typeof schema !== 'object') return errors;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (schema.type !== undefined) {
    const ok = schema.type === 'object' ? actual === 'object'
      : schema.type === 'array' ? actual === 'array'
        : schema.type === 'boolean' ? actual === 'boolean'
          : schema.type === 'string' ? actual === 'string'
            : schema.type === 'number' ? actual === 'number' && Number.isFinite(value)
              : schema.type === 'integer' ? actual === 'number' && Number.isInteger(value)
                : schema.type === 'null' ? actual === 'null'
                  : true;
    if (!ok) {
      errors.push(`${path}: type 应为 ${schema.type}，实得 ${actual}`);
      return errors;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(entry => Object.is(entry, value))) {
    errors.push(`${path}: 枚举不符`);
  }
  if (actual === 'object') {
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: 缺少必填 ${key}`);
    }
    for (const [key, child] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) errors.push(...validateAgainstSchema(child, value[key], `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) errors.push(`${path}: 未声明键 ${key}`);
      }
    }
  } else if (actual === 'array') {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${path}: minItems=${schema.minItems} 违规（长度 ${value.length}）`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${path}: maxItems=${schema.maxItems} 违规（长度 ${value.length}）`);
    }
    if (schema.items !== undefined) {
      value.forEach((entry, index) => {
        errors.push(...validateAgainstSchema(schema.items, entry, `${path}[${index}]`));
      });
    }
  } else if (actual === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${path}: minLength=${schema.minLength} 违规`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${path}: maxLength=${schema.maxLength} 违规`);
    }
  }
  return errors;
}

function declaredSchemaErrors(stage, args) {
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  return validateAgainstSchema(tool.parameters, args);
}

function gateDeclaredSchema(stage, args, label, checks) {
  const errors = declaredSchemaErrors(stage, args);
  checks.push({ label, errors });
  assert.deepEqual(errors, [],
    `[登记声明] ${label} 应先通过真实 tool.parameters 校验；实际 schema 违规：${JSON.stringify(errors)}`);
}

/* -------------------------------------------------------------------------- */
/* 公共小工具                                                                  */
/* -------------------------------------------------------------------------- */

async function makeMarkdownStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

function askedQuestions(stage) {
  return stage.host.asks.map(request => {
    const question = singleQuestion(request);
    return { id: question.id, question: question.question, detail: question.detail, options: labelsOf(question) };
  });
}

async function snapshotState(stage) {
  let domainRows = 0;
  for (const table of stage.backend.domains.values()) domainRows += table.size;
  return { files: await stage.files(), domainRows, bookRows: stage.bookRows() };
}

function instrumentReads(stage) {
  const fsService = stage.host.services.get('fs');
  const original = fsService.readText.bind(fsService);
  const log = [];
  fsService.readText = async (target, signal) => {
    log.push(typeof target?.displayPath === 'string' ? target.displayPath : String(target));
    return original(target, signal);
  };
  return log;
}

function instrumentExecute(stage) {
  const tool = stage.host.registered.get(ENTRY);
  const original = tool.execute;
  let count = 0;
  tool.execute = async (...args) => {
    count += 1;
    return original(...args);
  };
  return { get count() { return count; } };
}

function rowOf(result, actor) {
  const found = result.rows.find(row => row.actor === actor);
  assert.ok(found !== undefined, `回执 rows 应含 ${actor}`);
  return found;
}

function rowRef(result, actor) {
  const row = rowOf(result, actor);
  assert.equal(typeof row.ref, 'string', `${actor} 应有候选 ref`);
  return row.ref;
}

function refMap(firstRows, secondRows) {
  const map = new Map();
  for (const row of firstRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:first:${row.actor}>`);
  }
  for (const row of secondRows ?? []) {
    if (typeof row.ref === 'string') map.set(row.ref, `<ref:second:${row.actor}>`);
  }
  return map;
}

function normalizeOutcome(result, map) {
  const out = { ...result };
  if (Array.isArray(out.rows)) {
    out.rows = out.rows.map(row => (typeof row?.ref === 'string'
      ? { ...row, ref: map.get(row.ref) ?? `<unmapped:${row.ref}>` }
      : row));
  }
  if (Array.isArray(out.retainable)) {
    out.retainable = out.retainable.map(ref => map.get(ref) ?? `<unmapped:${String(ref)}>`);
  }
  return out;
}

function replaceRefs(text, map) {
  let out = text;
  for (const [ref, token] of map) out = out.split(ref).join(token);
  return out;
}

function secondBeatPayload(first) {
  const jia = rowRef(first, '甲一');
  const yi = rowRef(first, '乙二');
  return {
    selected: [jia, yi],
    deliveries: [
      { ref: jia, to: '乙二', channel: 'saw', fragment: FIRST_REPLIES['甲一'].text, recognized: true },
      { ref: yi, to: '甲一', channel: 'heard', fragment: FIRST_REPLIES['乙二'].text, recognized: true },
    ],
    changes: [{
      ref: jia, actor: '甲一', location: '合成场地·南渡口门口', doing: '在门口核对合成动作复核台账',
      noticedBy: ['乙二'],
    }],
  };
}

/* -------------------------------------------------------------------------- */
/* 四动作稀疏 / 全字段两路链                                                    */
/* -------------------------------------------------------------------------- */

async function runChain(t, shape) {
  const label = shape === 'full' ? '全字段' : '稀疏';
  const stage = await makeMarkdownStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();
  const schemaChecks = [];

  // 1) propose：读许可 → 提案确认。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposeUsed = shape === 'full'
    ? fullEnvelope('propose', { ...PROPOSE_FIELDS, people: peopleFor('full') })
    : { action: 'propose', ...PROPOSE_FIELDS, people: peopleFor('sparse') };
  if (shape === 'full') {
    assert.equal(Object.keys(proposeUsed).length, 15, '全字段 propose 应恰 15 个顶层键');
    assert.deepEqual(Object.keys(proposeUsed).sort(), [
      'action', 'at', 'changes', 'cutoff', 'deliveries', 'locked', 'owner', 'people', 'place',
      'projectDir', 'protagonist', 'reach', 'reserved', 'selected', 'sourcePath',
    ].sort(), '全字段 propose 顶层键应为登记并集 15 键');
    assert.equal(proposeUsed.projectDir, '.');
    assert.equal(proposeUsed.people.length, 3);
  } else {
    assert.equal(Object.keys(proposeUsed).length, 10, '稀疏 propose 只带用到的 10 个顶层键');
    assert.equal(Object.hasOwn(proposeUsed, 'projectDir'), false, '稀疏 propose 不补 projectDir');
    assert.equal(Object.hasOwn(proposeUsed, 'people'), true, 'propose 必带名单 people');
  }
  gateDeclaredSchema(stage, proposeUsed, `${label} propose`, schemaChecks);
  const proposed = await stage.entry('propose', proposeUsed);
  assert.equal(proposed.ok, true, `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1600)}`);
  assert.deepEqual(askedQuestions(stage).map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief'], `[${label}] propose 后应先到读许可与提案确认`);
  assert.equal(stage.starts.length, 0, `[${label}] propose 不得派发`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] propose 不得写盘`);

  // 2) rehearse：演员费用确认 → 第一拍。
  stage.queueConfirm('entry-scene-actors');
  const rehearseUsed = shape === 'full' ? fullEnvelope('rehearse') : { action: 'rehearse' };
  if (shape === 'full') {
    assert.equal(Object.keys(rehearseUsed).length, 15, '全字段 rehearse 应恰 15 个顶层键');
    assert.equal(rehearseUsed.projectDir, '.');
    assert.deepEqual(rehearseUsed.people, [], '全字段 rehearse 的 people 必须为精确 []');
    for (const key of ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist']) {
      assert.equal(rehearseUsed[key], '', `全字段 rehearse 的 ${key} 应为空串占位`);
    }
    for (const key of ['locked', 'reserved', 'reach', 'selected', 'deliveries', 'changes']) {
      assert.deepEqual(rehearseUsed[key], [], `全字段 rehearse 的 ${key} 应为空数组占位`);
    }
  } else {
    assert.deepEqual(rehearseUsed, { action: 'rehearse' }, '稀疏 rehearse 只带 action，省略 people');
    assert.equal(Object.hasOwn(rehearseUsed, 'people'), false, '稀疏 rehearse 必须省略 people');
  }
  gateDeclaredSchema(stage, rehearseUsed, `${label} rehearse`, schemaChecks);
  const first = await stage.entry('rehearse', rehearseUsed);
  assert.equal(first.ok, true, `[${label}] rehearse 应成功：${JSON.stringify(first).slice(0, 1600)}`);
  assert.deepEqual(askedQuestions(stage).map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'],
    `[${label}] rehearse 应先经演员费用确认`);
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES], `[${label}] 第一拍只派已确认 3 人`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] 第一拍不得写盘`);

  // 3) respond：显式选择与转送 → 第二拍。
  const respondPayload = secondBeatPayload(first);
  const respondUsed = shape === 'full'
    ? fullEnvelope('respond', respondPayload)
    : { action: 'respond', ...respondPayload };
  if (shape === 'full') {
    assert.equal(Object.keys(respondUsed).length, 15, '全字段 respond 应恰 15 个顶层键');
    assert.equal(respondUsed.projectDir, '.');
    assert.deepEqual(respondUsed.people, [], '全字段 respond 的 people 必须为精确 []');
    assert.deepEqual(respondUsed.selected, respondPayload.selected);
    assert.deepEqual(respondUsed.deliveries, respondPayload.deliveries);
    assert.deepEqual(respondUsed.changes, respondPayload.changes);
  } else {
    assert.equal(Object.hasOwn(respondUsed, 'people'), false, '稀疏 respond 必须省略 people');
    assert.equal(Object.hasOwn(respondUsed, 'projectDir'), false, '稀疏 respond 不补 projectDir');
  }
  gateDeclaredSchema(stage, respondUsed, `${label} respond`, schemaChecks);
  const second = await stage.entry('respond', respondUsed);
  assert.equal(second.ok, true, `[${label}] respond 应成功：${JSON.stringify(second).slice(0, 1600)}`);
  assert.equal(stage.host.asks.length, 3, `[${label}] respond 不得新增作者问答`);
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES, ...NAMES],
    `[${label}] 第二拍仍只派已确认 3 人`);
  assert.deepEqual(second.retainable, respondPayload.selected,
    `[${label}] retainable 应按选择顺序只留明选第一拍 ref`);

  // 4) discard：声明与执行都要接受未用名单的 [] / 省略。
  const discardUsed = shape === 'full' ? fullEnvelope('discard') : { action: 'discard' };
  if (shape === 'full') {
    assert.equal(Object.keys(discardUsed).length, 15, '全字段 discard 应恰 15 个顶层键');
    assert.deepEqual(discardUsed.people, [], '全字段 discard 的 people 必须为精确 []');
  } else {
    assert.equal(Object.hasOwn(discardUsed, 'people'), false, '稀疏 discard 必须省略 people');
  }
  gateDeclaredSchema(stage, discardUsed, `${label} discard`, schemaChecks);
  const discarded = await stage.entry('discard', discardUsed);
  assert.deepEqual(discarded, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });

  assert.equal(schemaChecks.length, 4, `[${label}] 四动作都应先过登记声明校验`);
  assert.equal(probe.count, 4, `[${label}] propose/rehearse/respond/discard 各一次 execute，无自动重试`);
  assert.equal(stage.host.asks.length, 3, `[${label}] 全程仅三问`);
  assert.equal(stage.answers.length, 3, `[${label}] 三问均由作者确认`);
  assert.equal(stage.bookRows(), 0, `[${label}] 不建书位`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] 全链零写盘`);
  assert.ok(reads.length >= 1, `[${label}] 应读过所选来源`);
  assert.equal(stage.resolveCalls.length >= 1, true, `[${label}] 两拍确实进入模型配置解析`);
  assert.deepEqual(
    [...new Set(stage.ledger.filter(entry => entry.kind === 'tool').map(entry => entry.name))],
    [ENTRY], `[${label}] 全程只用 writing_entry_scene，无降级调用`,
  );

  const callOf = (actor, round) => {
    const calls = stage.starts.filter(call => call.actor === actor);
    assert.ok(calls[round - 1] !== undefined, `${actor} 第 ${round} 拍应被唤醒`);
    return calls[round - 1];
  };
  const firstPackets = {};
  const firstPrompts = {};
  const secondPackets = {};
  const secondPrompts = {};
  for (const actor of NAMES) {
    firstPackets[actor] = callOf(actor, 1).packet;
    firstPrompts[actor] = callOf(actor, 1).prompt;
    secondPackets[actor] = callOf(actor, 2).packet;
    secondPrompts[actor] = callOf(actor, 2).prompt;
  }
  const firstMap = refMap(first.rows, []);
  const bothMap = refMap(first.rows, second.rows);
  const asked = askedQuestions(stage);
  const renders = {
    propose: stage.renderEntry(proposeUsed, proposed),
    rehearse: stage.renderEntry(rehearseUsed, first),
    respond: stage.renderEntry(respondUsed, second),
    discard: stage.renderEntry(discardUsed, discarded),
  };
  return {
    shape, label, stage, before, desired: undefined, reads, probe, schemaChecks,
    proposeUsed, proposed, first, second, discarded, asked, answers: [...stage.answers],
    firstPackets, firstPrompts, secondPackets, secondPrompts,
    firstNormalized: normalizeOutcome(first, firstMap),
    secondNormalized: normalizeOutcome(second, bothMap),
    renders,
    refs: { first: firstMap, both: bothMap },
  };
}

async function assertChainContent(flow) {
  const { label, stage, before, probe, proposed, first, second, discarded } = flow;
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.equal(proposed.peopleCount, 3);
  assert.deepEqual(proposed.basisCounts, { fixed: 2, proposal: 1, rumor: 0, unknown: 0 });
  assert.deepEqual(proposed.cast.map(item => item.name), [...NAMES]);
  assert.equal(first.action, 'rehearse');
  assert.equal(first.dispatched, 3);
  assert.equal(first.peopleCount, 3);
  assert.equal(first.maxBeats, 2);
  assert.equal(first.maxCalls, 6);
  assert.equal(second.action, 'respond');
  assert.equal(second.dispatched, 6);
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.equal(second.briefId, proposed.briefId);
  assert.equal(first.briefId, proposed.briefId);
  assert.equal(stage.starts.length, 6, `[${label}] 两拍共 6 次 startActivation`);
  assert.equal(stage.prompts.length, 6, `[${label}] 两拍共 6 份完整 prompt`);
  assert.equal(stage.replies.length, 6, `[${label}] 两拍共 6 次合成回包`);
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES, ...NAMES]);
  assert.deepEqual(discarded, { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
  assert.deepEqual(await snapshotState(stage), before, `[${label}] 全链零写盘、零稳定行`);
  assert.equal(probe.count, 4);
  assert.deepEqual(flow.asked.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors']);
  assert.deepEqual(flow.asked[0].options, [READ_CONFIRM, CANCEL]);
  assert.deepEqual(flow.asked[1].options, [BRIEF_CONFIRM, CANCEL]);
  assert.deepEqual(flow.asked[2].options, [ACTORS_CONFIRM, CANCEL]);
  assert.deepEqual(flow.asked[1].detail.includes('heard='), false, '跨类中性占位不得进入提案确认');
  assert.equal(flow.asked[1].detail.includes('debtKind=debt'), false, '中性占位不得成为债务展示');
  assert.equal(flow.asked[2].detail.startsWith('本场 3 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 6 次（每人每拍最多一次）。'),
    true, `[${label}] 演员费用确认应写清 3 人/2 拍/6 次`);
  assert.equal(flow.asked[1].detail.includes(LOCKED[0]), true, '提案确认应保留已定条件');
  assert.equal(flow.asked[1].detail.includes(RESERVED[0]), true, '提案确认应保留作者保留事项');
  assert.equal(JSON.stringify(first.rows).includes(RESERVED[0]), false, '第一拍 rows 不得泄漏保留事项');

  // 逐人实际收到的材料：只投本人；甲一=history+doing，乙二=feeling，丙三=空 life。
  for (const actor of NAMES) {
    const ownTexts = LIFE[actor].map(item => item.text);
    for (const other of NAMES) {
      for (const item of LIFE[other]) {
        const shouldHave = other === actor;
        assert.equal(flow.firstPrompts[actor].includes(item.text), shouldHave,
          `[${label}] 第一拍 ${actor} prompt ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
        assert.equal(JSON.stringify(flow.firstPackets[actor]).includes(item.text), shouldHave,
          `[${label}] 第一拍 ${actor} packet ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
        assert.equal(flow.secondPrompts[actor].includes(item.text), shouldHave,
          `[${label}] 第二拍 ${actor} prompt ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
        assert.equal(JSON.stringify(flow.secondPackets[actor]).includes(item.text), shouldHave,
          `[${label}] 第二拍 ${actor} packet ${shouldHave ? '应含' : '不得含'} ${other} 的材料`);
      }
    }
    assert.equal(ownTexts.length >= 0, true);
  }
  const jiaLife = flow.firstPackets['甲一'].entryLife;
  assert.equal(jiaLife.history.length, 1);
  assert.equal(jiaLife.doing.length, 1);
  assert.deepEqual(jiaLife.sayings, []);
  assert.deepEqual(jiaLife.obligations, []);
  assert.equal(Object.hasOwn(jiaLife.history[0], 'heard'), false, '事实类不得带跨类中性占位');
  const jiaHistory = flow.firstPackets['甲一'].entryLife.history[0];
  assert.deepEqual(Object.keys(jiaHistory).sort(), ['basis', 'text']);
  const yiLife = flow.firstPackets['乙二'].entryLife;
  assert.equal(yiLife.feelings.length, 1);
  assert.equal(yiLife.history.length, 0);
  for (const beat of [flow.firstPackets, flow.secondPackets]) {
    for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
      assert.deepEqual(beat['丙三'].entryLife[bucket], [], `[${label}] 空 life 的丙三不得被补造 ${bucket}`);
    }
  }
  // 两拍候选：甲一 act、乙二 speak、丙三 silent；第二拍不重抽。
  assert.equal(rowOf(first, '甲一').outcome, 'act');
  assert.equal(rowOf(first, '甲一').text, FIRST_REPLIES['甲一'].text);
  assert.equal(rowOf(first, '乙二').outcome, 'speak');
  assert.equal(rowOf(first, '乙二').text, FIRST_REPLIES['乙二'].text);
  assert.deepEqual(rowOf(first, '丙三'), { actor: '丙三', state: 'silent' });
  assert.equal(rowOf(second, '甲一').text, SECOND_REPLIES['甲一'].text);
  assert.equal(rowOf(second, '乙二').text, SECOND_REPLIES['乙二'].text);
  assert.deepEqual(rowOf(second, '丙三'), { actor: '丙三', state: 'silent' });
  assert.equal(rowOf(second, '甲一').state, 'candidate');
  assert.equal(rowOf(second, '乙二').state, 'candidate');
  assert.equal(flow.renders.propose.includes('材料计数：已定 2 / 提议 1 / 传闻 0 / 未知 0'), true);
  assert.equal(flow.renders.rehearse.includes(FIRST_REPLIES['甲一'].text), true);
  assert.equal(flow.renders.respond.includes(SECOND_REPLIES['甲一'].text), true);
  assert.equal(flow.renders.discard.includes('已丢弃'), true);
}

test('052-AI1 四动作稀疏/全字段两路：每步先过登记声明再实际执行，两路回执/逐人材料/两拍/空 life 逐段一致且 0 写盘', async t => {
  const sparse = await runChain(t, 'sparse');
  const full = await runChain(t, 'full');
  await assertChainContent(sparse);
  await assertChainContent(full);

  for (const flow of [sparse, full]) {
    for (const check of flow.schemaChecks) {
      assert.deepEqual(check.errors, [], `[${flow.label}] ${check.label} 登记声明应合规`);
    }
    assert.equal(flow.schemaChecks.length, 4);
  }

  // 稀疏 vs 全字段：同一输入语义逐段一致（ref 随机值单独归一）。
  assert.deepEqual(full.proposed, sparse.proposed,
    '全字段与稀疏 propose 回执（含 briefId/revision/basisCounts/cast）应逐字段一致');
  assert.equal(full.proposed.briefId, sparse.proposed.briefId, 'briefId 应逐字相同');
  assert.deepEqual(full.asked, sparse.asked, '三问题面/选项/detail 应逐字一致');
  assert.deepEqual(full.answers, sparse.answers, '三问实际选择应一致');
  assert.deepEqual(full.firstNormalized, sparse.firstNormalized,
    '第一拍回执（rows/retainable/dispatch）应一致');
  assert.deepEqual(full.secondNormalized, sparse.secondNormalized,
    '第二拍回执（rows/retainable/dispatch）应一致');
  for (const actor of NAMES) {
    assert.deepEqual(full.firstPackets[actor], sparse.firstPackets[actor],
      `第一拍 ${actor} 收到的个人材料 packet 应逐字段一致`);
    assert.equal(full.firstPrompts[actor], sparse.firstPrompts[actor],
      `第一拍 ${actor} 完整 prompt 应逐字一致`);
    assert.deepEqual(full.secondPackets[actor], sparse.secondPackets[actor],
      `第二拍 ${actor} 收到的个人材料 packet 应逐字段一致`);
    assert.equal(full.secondPrompts[actor], sparse.secondPrompts[actor],
      `第二拍 ${actor} 完整 prompt 应逐字一致`);
  }
  for (const action of ['propose', 'rehearse', 'respond', 'discard']) {
    assert.equal(
      replaceRefs(full.renders[action], full.refs.both),
      replaceRefs(sparse.renders[action], sparse.refs.both),
      `render ${action}（全字段 vs 稀疏）应逐字一致`,
    );
  }
});

/* -------------------------------------------------------------------------- */
/* 登记声明 / 模型可见说明 / propose 边界                                       */
/* -------------------------------------------------------------------------- */

/** 模型可见的三处说明都应写清 people 的归属与限制（只从注册对象读取，不读源码）。 */
function missingScopeTokens(description) {
  const missing = [];
  if (typeof description !== 'string' || description.length === 0) return ['description'];
  for (const token of ['people', 'propose', 'rehearse', 'respond', 'discard']) {
    if (!description.includes(token)) missing.push(token);
  }
  if (!/1\s*[–—\-~至到]\s*8/u.test(description)) missing.push('1–8 人');
  if (!description.includes('省略')) missing.push('省略');
  if (!description.includes('[]') && !description.includes('空数组')) missing.push('空数组');
  if (!/(不得|不能|不可|禁止|不允许)[^。\n]{0,60}(名单|带人|改人)/u.test(description)) missing.push('不得带人改名单');
  return missing;
}

test('052-AI2 登记声明与模型可见说明：people 仅 propose 1–8 人、后三动作省略或 []；propose 边界与有人的空 life 仍守', async t => {
  const stage = await makeStage(t);
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  const schema = tool.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['action']);
  assert.deepEqual(schema.properties.action.enum, ['propose', 'rehearse', 'respond', 'discard']);
  assert.deepEqual(Object.keys(schema.properties).sort(), [
    'action', 'at', 'changes', 'cutoff', 'deliveries', 'locked', 'owner', 'people', 'place',
    'projectDir', 'protagonist', 'reach', 'reserved', 'selected', 'sourcePath',
  ], '登记声明顶层仍应为并集 15 键');
  const peopleSchema = schema.properties.people;
  assert.equal(peopleSchema.type, 'array');
  assert.equal(peopleSchema.maxItems, 8, 'people.maxItems:8 仍保留（propose 1–8 人上限）');
  assert.ok(peopleSchema.minItems === undefined || peopleSchema.minItems === 0,
    `people 声明不得再对 [] 设 minItems 冲突；实际 minItems=${String(peopleSchema.minItems)}`);
  assert.equal(peopleSchema.items.additionalProperties, false);
  assert.equal(schema.properties.people.items.properties.life.items.additionalProperties, false);

  // 校验器自检：不是空校验器，能抓到 minItems / maxItems / 未声明键。
  assert.ok(validateAgainstSchema({ type: 'array', minItems: 1 }, []).some(item => item.includes('minItems')),
    '自写校验器应能抓到 minItems 违规');
  assert.ok(validateAgainstSchema({ type: 'array', maxItems: 2 }, [1, 2, 3]).some(item => item.includes('maxItems')),
    '自写校验器应能抓到 maxItems 违规');
  assert.ok(validateAgainstSchema({ type: 'object', additionalProperties: false, properties: {} }, { x: 1 })
    .some(item => item.includes('未声明键')), '自写校验器应能抓到未声明键');

  // 四动作 x 稀疏/全字段：未用名单省略或精确 [] 都应通过真实登记声明。
  const validSparse = [
    { action: 'propose', ...PROPOSE_FIELDS, people: peopleFor('sparse') },
    { action: 'rehearse' },
    { action: 'respond', selected: [], deliveries: [], changes: [] },
    { action: 'discard' },
  ];
  const validFull = [
    fullEnvelope('propose', { ...PROPOSE_FIELDS, people: peopleFor('full') }),
    fullEnvelope('rehearse'),
    fullEnvelope('respond', { selected: [], deliveries: [], changes: [] }),
    fullEnvelope('discard'),
  ];
  for (const [i, args] of [...validSparse, ...validFull].entries()) {
    assert.deepEqual(declaredSchemaErrors(stage, args), [],
      `${i < 4 ? '稀疏' : '全字段'}声明应合规：${JSON.stringify(args).slice(0, 600)}`);
  }
  assert.equal(validSparse[1].people, undefined, '稀疏 rehearse 应省略 people');
  assert.deepEqual(validFull[1].people, [], '全字段 rehearse 应可用精确 [] 占位');

  // propose：people=[] / 9 人仍应在执行层与声明层分别拒绝；不合法提案不得先问作者。
  assert.deepEqual(declaredSchemaErrors(stage, fullEnvelope('propose', { ...PROPOSE_FIELDS, people: [] })), [],
    '声明层允许 people=[]（1–8 由 propose 执行层拒绝 0 人，与动作共用声明相容）');
  const nine = [...NAMES, '丁一', '戊二', '己三', '庚四', '辛五', '壬六'].map(name => ({ name, life: [] }));
  assert.ok(declaredSchemaErrors(stage, fullEnvelope('propose', { ...PROPOSE_FIELDS, people: nine }))
    .some(error => error.includes('maxItems')), '9 人应超出 people.maxItems:8 的登记声明');
  const zero = await stage.entry('propose', fullEnvelope('propose', { ...PROPOSE_FIELDS, people: [] }));
  assert.equal(zero.ok, false, 'propose 0 人应被拒绝（people=[] 不能当有效提案名单）');
  assert.equal(zero.code, 'entry_scene_invalid', `propose 0 人应返回业务拒绝：${JSON.stringify(zero)}`);
  const nineResult = await stage.entry('propose', fullEnvelope('propose', { ...PROPOSE_FIELDS, people: nine }));
  assert.equal(nineResult.ok, false, 'propose 9 人应被拒绝');
  assert.equal(nineResult.code, 'entry_scene_invalid', `propose 9 人应返回业务拒绝：${JSON.stringify(nineResult)}`);
  assert.equal(stage.host.asks.length, 0, '非法 propose 不得先问作者');
  assert.equal(stage.starts.length, 0, '非法 propose 不得派发');
  assert.deepEqual(await stage.files(), {}, '非法 propose 不得写盘');

  // 模型可见说明：只从注册工具对象读取；三处都要写清 people 的归属与限制。
  const descriptions = [
    ['tool.description', tool.description],
    ['action.description', schema.properties.action.description],
    ['people.description', peopleSchema.description],
  ];
  for (const [name, text] of descriptions) {
    assert.deepEqual(missingScopeTokens(text), [], `${name} 应写清 people 归属与后三动作限制：${String(text).slice(0, 500)}`);
  }
  assert.match(peopleSchema.description, /propose/u);
  assert.match(peopleSchema.description, /1\s*[–—\-~至到]\s*8/u);
  assert.ok(/life|生活|入场前/u.test(peopleSchema.description), 'people 说明应保留生活/life 语义');

  // 有人的空 life 仍合法：1 人、life=[] 的全字段提案仍可到读许可→提案确认。
  const oneEmptyStage = await makeMarkdownStage(t);
  oneEmptyStage.queueReadConfirm();
  oneEmptyStage.queueConfirm('entry-scene-brief');
  const oneEmpty = fullEnvelope('propose', {
    ...PROPOSE_FIELDS,
    protagonist: '甲一',
    people: [{ name: '甲一', life: [] }],
  });
  assert.deepEqual(declaredSchemaErrors(oneEmptyStage, oneEmpty), [], '有人的空 life 全字段提案应过登记声明');
  const oneProposed = await oneEmptyStage.entry('propose', oneEmpty);
  assert.equal(oneProposed.ok, true, `有人的空 life 应仍合法：${JSON.stringify(oneProposed).slice(0, 800)}`);
  assert.equal(oneProposed.peopleCount, 1);
  assert.deepEqual(oneProposed.basisCounts, { fixed: 0, proposal: 0, rumor: 0, unknown: 0 });
  assert.deepEqual(askedQuestions(oneEmptyStage).map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief']);
  assert.equal(oneEmptyStage.starts.length, 0);
  assert.deepEqual(await oneEmptyStage.entry('discard'), { ok: true, action: 'discard', formalStateWritten: false, discarded: true });
});
