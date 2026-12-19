/**
 * 0.2.52 第二次返修｜actions 声明与全流程正例（repro-052）。
 *
 * 只经普通写作 apply（普通四开关 + entryScene:true；见 support/entry-scene-r2-harness 的 CONFIG）
 * 注册出的真实 writing_entry_scene；登记声明从真实 tool 对象
 * host.registered.get('writing_entry_scene').parameters 读取，绝不自造一份假 schema。
 * 材料、人名、回句全部是本文件自造的合成夜航台账短句，不是小说正文，不含真实作品/资料/账户。
 *
 * 本轮故障：四动作共用同一份 people 声明（minItems:1），而后三个动作实际不接受任何人。
 * 一场 3 人已确认提案后，全字段 rehearse 的 people=[] 过执行器却违登记声明；带原名单第一人
 * 或空名元素的 people 过登记声明却被执行器以「rehearse 不接受非空的 people 参数」拒绝 →
 * 当前不存在同时「登记声明合规且实际执行成功」的全字段后续。
 *
 * 本文件：
 *  - 自写覆盖 type/properties/required/additionalProperties/items(递归)/enum/minItems/
 *    maxItems/minLength/maxLength 的 JSON Schema 校验器；每个候选输入都先过登记声明，再调真实 execute。
 *  - 052-AD1/AD2/AD4 为初始红：people 候选矩阵无合规可执行解、people 声明与说明、
 *    全字段四动作链（people=[]）当前被 minItems 卡住。
 *  - 052-AD0/AD3/AD5 为当前即绿的对照：材料/校验器自检、稀疏四动作链、propose 边界。
 * 修好后整份应转绿；不得用缩小/伪造声明或只构造 [] 直接调 execute 报绿。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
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
/* 全新合成材料：合成夜航台账（全部自造、台账式短句，非小说正文）               */
/* -------------------------------------------------------------------------- */

const NAMES = Object.freeze(['阿澜', '白榆', '岑舟']);
const MD_PATH = '资料/合成夜航台账-052.md';
const OWNER = '作者口述·合成夜航052';
const CUTOFF = '夜航前·候灯廊';
const AT = '合成时点·夜航前';
const PLACE = '合成夜航站·候灯廊';
const PROTAGONIST = '阿澜';
const LOCKED = Object.freeze(['主角只能是阿澜']);
const RESERVED = Object.freeze(['岑舟的旧航签留到下一场再核对']);

/** 每人 6 条：history×2(fixed)、feeling×1(proposal)、plan×1(fixed)、doing×2(1 fixed/1 proposal)。 */
const SLOT_SPECS = Object.freeze([
  { kind: 'history', basis: 'fixed' },
  { kind: 'feeling', basis: 'proposal' },
  { kind: 'plan', basis: 'fixed' },
  { kind: 'doing', basis: 'proposal' },
  { kind: 'doing', basis: 'fixed' },
  { kind: 'history', basis: 'fixed' },
]);

function ledgerText(name, kind, ordinal) {
  switch (kind) {
    case 'history':
      return ordinal === 0
        ? `${name}在合成夜航站候灯廊抄过第 1 栏潮位。`
        : `${name}在合成夜航站的缆桩旁补过第 2 段缆绳。`;
    case 'feeling':
      return `${name}对今夜这班夜航的安排有些迟疑。`;
    case 'plan':
      return `${name}打算交班前把夜航台账重排一遍。`;
    case 'doing':
      return ordinal === 0
        ? `${name}正在把夜航台账摊在候灯廊的木台上。`
        : `${name}正在给候灯廊的尾灯换灯芯。`;
    default:
      throw new Error(`未知 kind：${String(kind)}`);
  }
}

function buildLedger() {
  const byName = new Map();
  const all = [];
  for (const name of NAMES) {
    const entries = [];
    const seen = new Map();
    for (const spec of SLOT_SPECS) {
      const ordinal = seen.get(spec.kind) ?? 0;
      seen.set(spec.kind, ordinal + 1);
      const text = ledgerText(name, spec.kind, ordinal);
      const entry = { kind: spec.kind, text, basis: spec.basis };
      if (spec.basis === 'fixed') entry.quote = text;
      entries.push(entry);
      all.push({ name, ...entry });
    }
    byName.set(name, entries);
  }
  return { byName, all };
}

const LEDGER = buildLedger();
const LIFE = LEDGER.byName;
const ALL_ENTRIES = LEDGER.all;
/** 提案确认 detail 按人物、按桶（history→feelings→plans→doing）逐条展示；不是 life 输入顺序。 */
const DETAIL_ORDER = NAMES.flatMap(name => ['history', 'feeling', 'plan', 'doing']
  .flatMap(kind => LIFE.get(name).filter(entry => entry.kind === kind)));

const MD_TEXT = [
  '# 052 合成夜航台账（离线测试自造材料）',
  '',
  '本文件是测试自造的台账式短句，不是小说正文，不含真实作品、资料、账户或模型输出。',
  '',
  ...ALL_ENTRIES.map(entry => `- ${entry.text}`),
  '',
].join('\n');

/** 上一轮已修好的“新组合”13 键全字段壳：本文件用同一合法形状，避免把旧故障混进本轮。 */
const NEUTRAL_NEW = Object.freeze({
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
const FULL_FIELDS = Object.freeze(['kind', 'text', 'basis', 'quote', ...Object.keys(NEUTRAL_NEW)]);

function lifeFor(shape, name) {
  return LIFE.get(name).map(entry => {
    const base = { kind: entry.kind, text: entry.text, basis: entry.basis };
    if (shape === 'sparse') return entry.basis === 'fixed' ? { ...base, quote: entry.quote } : base;
    return { ...base, quote: entry.basis === 'fixed' ? entry.quote : '', ...NEUTRAL_NEW };
  });
}

function peopleFor(shape) {
  return NAMES.map(name => ({ name, life: lifeFor(shape, name) }));
}

/* -------------------------------------------------------------------------- */
/* 自写 JSON Schema 校验器（覆盖本轮登记声明所用关键词；items 递归）             */
/* -------------------------------------------------------------------------- */

function jsonTypeName(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesJsonType(value, type) {
  switch (type) {
    case 'null': return value === null;
    case 'array': return Array.isArray(value);
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'string': return typeof value === 'string';
    case 'boolean': return typeof value === 'boolean';
    default: return false;
  }
}

/**
 * 最小但真实的 JSON Schema 子集校验：type（含类型数组）、enum、const、properties、
 * required、additionalProperties、items（对象 schema 递归/元组）、minItems、maxItems、
 * minLength、maxLength、pattern。返回带路径的违规原文数组；空数组=合规。
 */
function validateAgainstSchema(value, schema, path = '$') {
  const errors = [];
  if (schema === true || schema === undefined || schema === null) return errors;
  if (schema === false) return [`${path}: schema 为 false，不允许任何值`];
  if (typeof schema !== 'object' || Array.isArray(schema)) return errors;

  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length > 0 && !types.some(type => matchesJsonType(value, type))) {
    return [`${path}: type 应为 ${types.join('|')}，实际为 ${jsonTypeName(value)}（${JSON.stringify(value)}）`];
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) {
    errors.push(`${path}: const 应为 ${JSON.stringify(schema.const)}，实际 ${JSON.stringify(value)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(candidate => isDeepStrictEqual(value, candidate))) {
    errors.push(`${path}: enum 应为 ${JSON.stringify(schema.enum)} 之一，实际 ${JSON.stringify(value)}`);
  }

  if (typeof value === 'string') {
    const length = [...value].length;
    if (typeof schema.minLength === 'number' && length < schema.minLength) {
      errors.push(`${path}: minLength=${schema.minLength} 违规（字符串实际长度 ${length}）`);
    }
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) {
      errors.push(`${path}: maxLength=${schema.maxLength} 违规（字符串实际长度 ${length}）`);
    }
    if (typeof schema.pattern === 'string' && !(new RegExp(schema.pattern, 'u')).test(value)) {
      errors.push(`${path}: pattern=${schema.pattern} 不匹配`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${path}: minItems=${schema.minItems} 违规（数组实际长度 ${value.length}）`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${path}: maxItems=${schema.maxItems} 违规（数组实际长度 ${value.length}）`);
    }
    if (schema.items !== undefined) {
      if (Array.isArray(schema.items)) {
        value.forEach((item, index) => {
          if (index < schema.items.length) {
            errors.push(...validateAgainstSchema(item, schema.items[index], `${path}[${index}]`));
          } else if (schema.additionalItems === false) {
            errors.push(`${path}[${index}]: additionalItems=false 不允许额外项`);
          }
        });
      } else {
        value.forEach((item, index) => {
          errors.push(...validateAgainstSchema(item, schema.items, `${path}[${index}]`));
        });
      }
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties ?? {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: required 缺少必填键 ${key}`);
    }
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (Object.hasOwn(properties, key)) {
        errors.push(...validateAgainstSchema(child, properties[key], childPath));
      } else if (schema.additionalProperties === false) {
        errors.push(`${childPath}: additionalProperties=false 不允许未声明键 ${key}`);
      } else if (schema.additionalProperties !== undefined && typeof schema.additionalProperties === 'object') {
        errors.push(...validateAgainstSchema(child, schema.additionalProperties, childPath));
      }
    }
  }
  return errors;
}

function registeredTool(stage) {
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined && typeof tool.execute === 'function' && tool.parameters !== null
    && typeof tool.parameters === 'object', '普通 apply 应注册带 parameters/execute 的真实 writing_entry_scene');
  return tool;
}

/** 从真实登记声明取违规原文（空数组=合规）；不读源码，不复制 schema。 */
function declaredSchemaErrors(stage, args) {
  return validateAgainstSchema(args, registeredTool(stage).parameters);
}

/** 每个候选输入都先过登记声明，再允许调用真实 execute。 */
function gateDeclaredSchema(stage, args, label, checks) {
  const errors = declaredSchemaErrors(stage, args);
  if (Array.isArray(checks)) checks.push({ label, errors });
  assert.deepEqual(errors, [],
    `[登记声明] ${label} 应先通过真实 tool.parameters 校验；实际 schema 违规原文：${JSON.stringify(errors)}`);
  return errors;
}

/* -------------------------------------------------------------------------- */
/* 15 键全信封（四动作声明并集）与每拍合成回包                                */
/* -------------------------------------------------------------------------- */

const ENVELOPE_KEYS = Object.freeze([
  'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
  'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
]);
/** 本轮真实复试的全字段后续正是 projectDir='.'（归一为工作区根），其余不适用项精确空占位。 */
const ENVELOPE_EMPTY = Object.freeze({
  projectDir: '.', sourcePath: '', owner: '', cutoff: '', at: '', place: '', protagonist: '',
  locked: [], reserved: [], people: [], reach: [], selected: [], deliveries: [], changes: [],
});
const PROPOSE_POPULATED = Object.freeze([
  'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'people',
]);

function fullEnvelope(action, applicable = {}) {
  return { action, ...structuredClone(ENVELOPE_EMPTY), ...applicable };
}

function fullProposeArgs() {
  return fullEnvelope('propose', {
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: peopleFor('full'),
  });
}

/** 稀疏 propose：只带用到的顶层键（不补 projectDir/reach/selected/deliveries/changes）。 */
function sparseProposeArgs() {
  return {
    action: 'propose',
    sourcePath: MD_PATH,
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: PROTAGONIST,
    locked: [...LOCKED],
    reserved: [...RESERVED],
    people: peopleFor('sparse'),
  };
}

/** 防测试自己“假送全字段”：恰 15 键、未适用项为精确空占位、适用项非空。 */
function assertFullEnvelope(envelope, label, populated = []) {
  assert.deepEqual(Object.keys(envelope).sort(), [...ENVELOPE_KEYS].sort(),
    `${label} 应恰 15 个顶层键`);
  assert.equal(envelope.projectDir, '.', `${label} projectDir 应为 '.'（本轮真实复试的全字段形状）`);
  const used = new Set(populated);
  for (const key of ENVELOPE_KEYS) {
    if (key === 'action' || key === 'projectDir' || used.has(key)) continue;
    assert.deepEqual(envelope[key], ENVELOPE_EMPTY[key],
      `${label} 不适用项 ${key} 必须是精确空串/空数组占位`);
  }
  for (const key of populated) {
    const value = envelope[key];
    const nonEmpty = Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.length > 0;
    assert.ok(nonEmpty, `${label} 适用项 ${key} 应带真实值`);
  }
  return envelope;
}

/* 第一拍 / 第二拍合成回包（全部自造，非作品正文）。 */
const ACT_1 = '把夜航台账合上，起身走到候灯廊口。';
const SPEECH_1 = '潮位牌先别收，等夜航船过了再核。';
const SPEECH_2 = '廊下那盏尾灯该换灯芯了，别让它灭了。';
const HALF_1 = '潮位牌先别收';
const NEW_PLACE = '合成夜航站·候灯廊口';
const NEW_DOING = '在候灯廊口核对潮位牌';
const SECOND_ACT = '把夜航台账夹回木架，退回候灯廊里。';
const SECOND_SPEECH = '缆绳先按台账再点一遍。';

const FIRST_REPLIES = Object.freeze({
  阿澜: { outcome: 'act', text: ACT_1 },
  白榆: { outcome: 'speak', text: SPEECH_1 },
  岑舟: { outcome: 'speak', text: SPEECH_2 },
});
const SECOND_REPLIES = Object.freeze({
  阿澜: { outcome: 'act', text: SECOND_ACT },
  白榆: { outcome: 'speak', text: SECOND_SPEECH },
  岑舟: { outcome: 'silent', text: '' },
});

/** 同一 actor 第一次被唤醒按第一拍回包、第二次按第二拍回包（Map 必须真的写入计数）。 */
function syntheticReplies() {
  const seen = new Map();
  return packet => {
    const n = (seen.get(packet.actor) ?? 0) + 1;
    seen.set(packet.actor, n);
    return (n === 1 ? FIRST_REPLIES : SECOND_REPLIES)[packet.actor] ?? { outcome: 'silent', text: '' };
  };
}

function secondBeatPayload(first) {
  const rows = new Map(first.rows.map(row => [row.actor, row]));
  const rowOf = actor => {
    const row = rows.get(actor);
    assert.ok(row !== undefined && typeof row.ref === 'string', `${actor} 第一拍应有候选 ref`);
    return row;
  };
  const a = rowOf('阿澜');
  const b = rowOf('白榆');
  const c = rowOf('岑舟');
  return {
    selected: [a.ref, b.ref, c.ref],
    deliveries: [
      { ref: a.ref, to: '白榆', channel: 'saw', fragment: ACT_1, recognized: true },
      { ref: a.ref, to: '岑舟', channel: 'saw', fragment: ACT_1, recognized: true },
      { ref: b.ref, to: '阿澜', channel: 'heard', fragment: SPEECH_1, recognized: true },
      { ref: b.ref, to: '岑舟', channel: 'half_heard', fragment: HALF_1, recognized: false },
      { ref: c.ref, to: '阿澜', channel: 'heard', fragment: SPEECH_2, recognized: true },
    ],
    changes: [{
      ref: a.ref,
      actor: '阿澜',
      location: NEW_PLACE,
      doing: NEW_DOING,
      noticedBy: ['白榆'],
      reach: [],
    }],
  };
}

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

async function makeDocsStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

/** 记录宿主 fs.readText（最外层只读入口），证明拒绝前没有先读源。 */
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

/** 普通注册对象上的 execute 计数：确认每次调用只进一次 execute（无自动重试/隐藏补发）。 */
function instrumentExecute(stage) {
  const tool = registeredTool(stage);
  const original = tool.execute;
  let count = 0;
  tool.execute = async function countedExecute(...args) {
    count += 1;
    return original.apply(this, args);
  };
  return { get count() { return count; } };
}

async function snapshotState(stage) {
  let domainRows = 0;
  for (const table of stage.backend.domains.values()) domainRows += table.size;
  return { files: await stage.files(), domainRows, bookRows: stage.bookRows() };
}

function askedQuestions(stage) {
  return stage.host.asks.map(request => {
    const question = singleQuestion(request);
    return { id: question.id, question: question.question, detail: question.detail, options: labelsOf(question) };
  });
}

async function attempt(call) {
  try {
    return { threw: false, result: await call() };
  } catch (error) {
    return { threw: true, error: { name: error?.name ?? 'Error', message: error?.message ?? String(error) } };
  }
}

function rejectionText(outcome) {
  return outcome.threw
    ? `抛出 ${outcome.error.name}: ${outcome.error.message}`
    : JSON.stringify(outcome.result).slice(0, 1800);
}

function assertSameText(label, expected, actual) {
  if (expected === actual) return;
  if (typeof expected !== 'string' || typeof actual !== 'string') {
    assert.fail(`${label} 应均为字符串：expected=${typeof expected}, actual=${typeof actual}`);
  }
  const limit = Math.min(expected.length, actual.length);
  let at = 0;
  while (at < limit && expected[at] === actual[at]) at += 1;
  assert.fail(`${label} 应在第 ${at} 个字符起不同（长度 ${expected.length}/${actual.length}）：\n`
    + `  A=${JSON.stringify(expected.slice(Math.max(0, at - 80), at + 160))}\n`
    + `  B=${JSON.stringify(actual.slice(Math.max(0, at - 80), at + 160))}`);
}

function assertSameQuestions(label, expected, actual) {
  assert.equal(actual.length, expected.length, `${label} 作者问题数量应一致`);
  for (let index = 0; index < expected.length; index += 1) {
    const left = expected[index];
    const right = actual[index];
    assert.equal(right.id, left.id, `${label} 第 ${index + 1} 问 id`);
    assert.equal(right.question, left.question, `${label} 第 ${index + 1} 问 question`);
    assert.deepEqual(right.options, left.options, `${label} 第 ${index + 1} 问 options`);
    assertSameText(`${label} 第 ${index + 1} 问（${left.id}）detail`, left.detail, right.detail);
  }
}

function refMaps(firstRows, secondRows) {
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

/** 核查三处模型可见说明是否写清 people 的归属与后三动作的合法形状。 */
function missingPeopleScopeTokens(description) {
  const missing = [];
  if (typeof description !== 'string' || description.length === 0) return ['description 非空字符串'];
  if (!description.includes('people')) missing.push('people');
  if (!description.includes('propose')) missing.push('propose');
  for (const action of ['rehearse', 'respond', 'discard']) {
    if (!description.includes(action)) missing.push(action);
  }
  if (!/(?:1\s*(?:[–—\-~～]|至|到)\s*8)/u.test(description)) missing.push('1–8 人');
  if (!description.includes('省略')) missing.push('省略');
  if (!description.includes('[]') && !description.includes('空数组')) missing.push('精确 [] / 空数组');
  if (!/(不得|不能|不可|禁止|不允许)[^。\n]{0,60}(名单|带人|改人)/u.test(description)) {
    missing.push('不得带人改名单');
  }
  return missing;
}

/* -------------------------------------------------------------------------- */
/* 逐人材料期望与 packet/prompt 内容断言                                        */
/* -------------------------------------------------------------------------- */

function expectedDoing(name) {
  return LIFE.get(name)
    .filter(entry => entry.kind === 'doing')
    .map(entry => entry.text)
    .join('；')
    .slice(0, 600);
}

function expectedEntryLife(name) {
  const own = LIFE.get(name);
  const pick = kind => own.filter(entry => entry.kind === kind).map(entry => ({ text: entry.text, basis: entry.basis }));
  return {
    asOf: AT,
    history: pick('history'),
    feelings: pick('feeling'),
    plans: pick('plan'),
    doing: pick('doing'),
    sayings: [],
    obligations: [],
    unknowns: [],
  };
}

function assertNoReserved(packet, prompt, label) {
  assert.equal(JSON.stringify(packet).includes(RESERVED[0]), false, `${label} packet 不得投出作者保留事项`);
  assert.equal(prompt.includes(RESERVED[0]), false, `${label} prompt 不得投出作者保留事项`);
}

/** 本人只拿到自己的 life：其他两人的任何台账句都不得进 packet/prompt。 */
function assertOnlyOwnLife(packet, actor, prompt) {
  for (const name of NAMES) {
    if (name === actor) continue;
    for (const entry of LIFE.get(name)) {
      assert.equal(JSON.stringify(packet).includes(entry.text), false,
        `${actor} 的 packet 不得含 ${name} 的生活条目：${entry.text}`);
      assert.equal(prompt.includes(entry.text), false,
        `${actor} 的 prompt 不得含 ${name} 的生活条目：${entry.text}`);
    }
  }
  for (const entry of LIFE.get(actor)) {
    assert.ok(prompt.includes(entry.text), `${actor} 的 prompt 应含本人的生活条目：${entry.text}`);
  }
}

/** entryLife 只投本人四类事实：不带 quote、不带任何跨类中性默认字段。 */
function assertEntryLife(packet, actor) {
  const { note, ...entryLife } = packet.entryLife;
  assert.equal(typeof note, 'string', `${actor} entryLife.note 应为字符串`);
  assert.ok(note.includes('这是你本人的入场前生活'), `${actor} entryLife.note 应说明是本人入场前生活`);
  assert.deepEqual(entryLife, expectedEntryLife(actor),
    `${actor} entryLife 只能是本人 history/feelings/plans/doing，不得夹带跨类中性默认或 quote`);
}

function assertFirstBeatContent(stage, actor) {
  const calls = stage.starts.filter(call => call.actor === actor);
  assert.equal(calls.length, 2, `${actor} 应两拍各一次 startActivation`);
  const { packet, prompt } = calls[0];
  assert.equal(packet.version, 1);
  assert.equal(packet.actor, actor);
  assert.deepEqual(packet.memories, []);
  assert.deepEqual(packet.relationships, []);
  assert.deepEqual(packet.situation, {
    location: PLACE,
    present: NAMES.filter(name => name !== actor),
    doing: expectedDoing(actor),
  }, `${actor} 第一拍 situation 应只含初始位置、在场与 doing`);
  assert.deepEqual(packet.perceived, []);
  for (const key of ['ownOutward', 'priorHeard', 'priorSaid', 'priorScene', 'priorActions']) {
    assert.equal(Object.hasOwn(packet, key), false, `第一拍 ${actor} 不得带 ${key}`);
  }
  assertEntryLife(packet, actor);
  assert.ok(prompt.startsWith('只反应眼前这一拍。仅使用下面的本角色材料：'),
    `${actor} 第一拍 prompt 应以既有角色提示开头`);
  assert.ok(prompt.includes(`"actor": "${actor}"`), `${actor} prompt 应标识本人 actor`);
  assert.ok(prompt.includes('"entryLife"'), `${actor} prompt 应带 entryLife`);
  assertOnlyOwnLife(packet, actor, prompt);
  assertNoReserved(packet, prompt, `第一拍 ${actor}`);
}

/** 第二拍逐人可见细节（含匿名半听、未被通知者不补全）。 */
function assertSecondBeatContent(stage) {
  const callOf = (actor, round) => {
    const calls = stage.starts.filter(call => call.actor === actor);
    assert.equal(calls.length, 2, `${actor} 应两拍各一次 startActivation`);
    return calls[round - 1];
  };
  const a = callOf('阿澜', 2);
  const b = callOf('白榆', 2);
  const c = callOf('岑舟', 2);

  assert.equal(a.packet.situation.location, NEW_PLACE);
  assert.equal(a.packet.situation.doing, NEW_DOING);
  assert.deepEqual(a.packet.situation.present, []);
  assert.deepEqual(a.packet.situation.noticedChanges, [{ actor: '阿澜', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(a.packet.situation.audible, ['白榆', '岑舟']);
  assert.deepEqual(a.packet.perceived, [
    { channel: 'heard', fragment: SPEECH_1, recognizedFrom: '白榆' },
    { channel: 'heard', fragment: SPEECH_2, recognizedFrom: '岑舟' },
  ]);
  assert.deepEqual(a.packet.ownOutward.items, [{ kind: 'did', text: ACT_1 }]);
  assert.ok(a.prompt.includes(NEW_PLACE) && a.prompt.includes(NEW_DOING), '阿澜 prompt 应含自己的新位置与 doing');
  assert.ok(a.prompt.includes(SPEECH_1) && a.prompt.includes(SPEECH_2), '阿澜 prompt 应含听清的两人整句');

  assert.equal(b.packet.situation.location, PLACE);
  assert.equal(b.packet.situation.doing, expectedDoing('白榆'));
  assert.deepEqual(b.packet.situation.present, ['岑舟']);
  assert.deepEqual(b.packet.situation.noticedChanges, [{ actor: '阿澜', from: PLACE, to: NEW_PLACE }]);
  assert.deepEqual(b.packet.situation.audible, ['阿澜', '岑舟']);
  assert.deepEqual(b.packet.perceived, [{ channel: 'saw', fragment: ACT_1, recognizedFrom: '阿澜' }]);
  assert.deepEqual(b.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_1 }]);
  assert.ok(b.prompt.includes(ACT_1), '白榆 prompt 应含看见的阿澜动作');
  assert.ok(b.prompt.includes('"noticedChanges"'), '白榆 prompt 应带 noticedChanges');

  assert.equal(c.packet.situation.location, PLACE);
  assert.equal(c.packet.situation.doing, expectedDoing('岑舟'));
  assert.deepEqual(c.packet.situation.present, ['阿澜', '白榆']);
  assert.equal(Object.hasOwn(c.packet.situation, 'noticedChanges'), false, '岑舟未被列 noticedBy，不得收 noticedChanges');
  assert.deepEqual(c.packet.situation.audible, ['阿澜', '白榆']);
  assert.deepEqual(c.packet.perceived, [
    { channel: 'saw', fragment: ACT_1, recognizedFrom: '阿澜' },
    { channel: 'half_heard', fragment: HALF_1 },
  ]);
  assert.equal(Object.hasOwn(c.packet.perceived[1], 'recognizedFrom'), false, '半听匿名，不补来源');
  assert.deepEqual(c.packet.ownOutward.items, [{ kind: 'said', text: SPEECH_2 }]);
  assert.ok(c.prompt.includes(HALF_1), '岑舟 prompt 应含半句片段');
  assert.equal(c.prompt.includes(SPEECH_1), false, '岑舟只看半句，不得补成整句');
  assert.equal(JSON.stringify(c.packet).includes(SPEECH_1), false, '岑舟 packet 不得含白榆整句');
  assert.equal(JSON.stringify(c.packet).includes(NEW_PLACE), false, '岑舟未被通知变化，不得知道阿澜新位置');
  assert.equal(JSON.stringify(c.packet).includes(NEW_DOING), false, '岑舟未被通知变化，不得知道阿澜新 doing');

  for (const [actor, call] of [['阿澜', a], ['白榆', b], ['岑舟', c]]) {
    assert.deepEqual(call.packet.memories, []);
    assert.deepEqual(call.packet.relationships, []);
    assertEntryLife(call.packet, actor);
    assertOnlyOwnLife(call.packet, actor, call.prompt);
    assertNoReserved(call.packet, call.prompt, `第二拍 ${actor}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 四动作稀疏 / 全字段链：每步先过登记声明，再真实执行                          */
/* -------------------------------------------------------------------------- */

async function runChain(t, shape) {
  const label = shape === 'full' ? '全字段' : '稀疏';
  const stage = await makeDocsStage(t);
  const before = await snapshotState(stage);
  const reads = instrumentReads(stage);
  const probe = instrumentExecute(stage);
  stage.actorReply = syntheticReplies();
  const schemaChecks = [];

  // 1) propose：读许可 → 提案确认。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const proposeUsed = shape === 'full' ? fullProposeArgs() : sparseProposeArgs();
  if (shape === 'full') assertFullEnvelope(proposeUsed, `${label} propose`, PROPOSE_POPULATED);
  else assert.equal(Object.hasOwn(proposeUsed, 'people'), true, 'propose 必带已确认名单 people');
  gateDeclaredSchema(stage, proposeUsed, `${label} propose`, schemaChecks);
  const proposed = await stage.entry('propose', proposeUsed);
  assert.equal(proposed.ok, true, `[${label}] propose 应成功：${JSON.stringify(proposed).slice(0, 1600)}`);
  const askedAfterPropose = askedQuestions(stage);
  assert.deepEqual(askedAfterPropose.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief'], `[${label}] propose 后应只问读许可与提案确认`);
  assert.equal(stage.starts.length, 0, `[${label}] propose 确认资料不得派发演员`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] propose 确认资料不得写盘`);

  // 2) rehearse：actors 费用确认 → 第一拍。
  stage.queueConfirm('entry-scene-actors');
  const rehearseUsed = shape === 'full' ? fullEnvelope('rehearse') : { action: 'rehearse' };
  if (shape === 'full') {
    assertFullEnvelope(rehearseUsed, `${label} rehearse`, []);
    assert.deepEqual(rehearseUsed.people, [], '全字段 rehearse 的 people 必须精确 []');
  } else {
    assert.equal(Object.hasOwn(rehearseUsed, 'people'), false, '稀疏 rehearse 必须省略 people');
  }
  gateDeclaredSchema(stage, rehearseUsed,
    `${label} rehearse（${shape === 'full' ? '全字段 people=[]' : '稀疏省略 people'}）`, schemaChecks);
  const first = await stage.entry('rehearse', rehearseUsed);
  assert.equal(first.ok, true,
    `[${label}] rehearse 应成功（${shape === 'full' ? 'people=[] 全字段' : '省略 people'}）：${JSON.stringify(first).slice(0, 1600)}`);
  const askedAfterRehearse = askedQuestions(stage);
  assert.deepEqual(askedAfterRehearse.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'],
    `[${label}] rehearse 应在费用确认后才派发第一拍`);
  assert.equal(stage.starts.length, 3, `[${label}] 第一拍只应派发已确认的 3 人`);
  assert.deepEqual(await snapshotState(stage), before, `[${label}] rehearse 第一拍不得写盘`);

  // 3) respond：只按第一拍明选与可见片段进入第二拍。
  const respondPayload = secondBeatPayload(first);
  const respondUsed = shape === 'full'
    ? fullEnvelope('respond', respondPayload)
    : { action: 'respond', ...respondPayload };
  if (shape === 'full') {
    assertFullEnvelope(respondUsed, `${label} respond`, ['selected', 'deliveries', 'changes']);
    assert.deepEqual(respondUsed.people, [], '全字段 respond 的 people 必须精确 []');
  } else {
    assert.equal(Object.hasOwn(respondUsed, 'people'), false, '稀疏 respond 必须省略 people');
    assert.equal(Object.hasOwn(respondUsed, 'projectDir'), false, '稀疏 respond 不补 projectDir');
  }
  gateDeclaredSchema(stage, respondUsed,
    `${label} respond（${shape === 'full' ? '全字段 people=[]' : '稀疏省略 people'}）`, schemaChecks);
  const second = await stage.entry('respond', respondUsed);
  assert.equal(second.ok, true,
    `[${label}] respond 应成功（${shape === 'full' ? 'people=[] 全字段' : '省略 people'}）：${JSON.stringify(second).slice(0, 1600)}`);
  const askedAfterRespond = askedQuestions(stage);
  assert.equal(askedAfterRespond.length, 3, `[${label}] respond 不得新增作者问答`);

  // 4) discard：全链收尾，继续验证登记声明对 people=[] 的相容。
  const discardUsed = shape === 'full' ? fullEnvelope('discard') : { action: 'discard' };
  if (shape === 'full') {
    assertFullEnvelope(discardUsed, `${label} discard`, []);
    assert.deepEqual(discardUsed.people, [], '全字段 discard 的 people 必须精确 []');
  } else {
    assert.equal(Object.hasOwn(discardUsed, 'people'), false, '稀疏 discard 必须省略 people');
  }
  gateDeclaredSchema(stage, discardUsed,
    `${label} discard（${shape === 'full' ? '全字段 people=[]' : '稀疏省略 people'}）`, schemaChecks);
  const discarded = await stage.entry('discard', discardUsed);
  assert.deepEqual(discarded, { ok: true, action: 'discard', formalStateWritten: false, discarded: true },
    `[${label}] discard 回执`);

  const asked = askedQuestions(stage);
  const answers = [...stage.answers];
  const callOf = (actor, round) => {
    const calls = stage.starts.filter(call => call.actor === actor);
    assert.ok(calls[round - 1] !== undefined, `${actor} 应有第 ${round} 次 startActivation`);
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
  const renders = {
    propose: stage.renderEntry(proposeUsed, proposed),
    rehearse: stage.renderEntry(rehearseUsed, first),
    respond: stage.renderEntry(respondUsed, second),
    discard: stage.renderEntry(discardUsed, discarded),
  };
  return {
    shape, label, stage, before, reads, probe, schemaChecks,
    proposeUsed, proposed, askedAfterPropose,
    rehearseUsed, first, askedAfterRehearse,
    respondPayload, respondUsed, second, askedAfterRespond,
    discardUsed, discarded, asked, answers,
    firstPackets, firstPrompts, secondPackets, secondPrompts, renders,
  };
}

/** 对一份四动作链做实际内容断言（不只看 ok / isError）。 */
async function assertChainContent(flow) {
  const { label, stage, before, reads, probe, proposed, first, second, discarded } = flow;
  assert.equal(flow.schemaChecks.length, 4, `${label} 四动作都应先过登记声明校验`);
  for (const check of flow.schemaChecks) {
    assert.deepEqual(check.errors, [], `${label} ${check.label} 的登记声明校验应为空：${JSON.stringify(check.errors)}`);
  }

  // 三问三答：资料选择、提案确认、演员费用分开。
  assert.deepEqual(flow.asked.map(question => question.id),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'], `${label} 问题序列`);
  assert.deepEqual(flow.answers.map(item => `${item.questionId}:${item.selected}`), [
    `entry-scene-read:${READ_CONFIRM}`,
    `entry-scene-brief:${BRIEF_CONFIRM}`,
    `entry-scene-actors:${ACTORS_CONFIRM}`,
  ], `${label} 作者实际选择`);
  assert.deepEqual(flow.asked[0].options, [READ_CONFIRM, CANCEL]);
  assert.deepEqual(flow.asked[1].options, [BRIEF_CONFIRM, CANCEL]);
  assert.deepEqual(flow.asked[2].options, [ACTORS_CONFIRM, CANCEL]);
  assert.equal(stage.host.asks.length, 3, `${label} 全链恰三问`);
  assert.equal(stage.answers.length, 3, `${label} 三问全部由作者确认`);

  // 读许可 detail 不得先泄露正文、修订；提案确认逐人逐条；费用确认写清 3 人/2 拍/6 次。
  const [readQ, briefQ, actorsQ] = flow.asked;
  assert.ok(readQ.detail.includes('【只读权限 · 尚未读取这份 Markdown】'));
  for (const token of [MD_PATH, OWNER, CUTOFF, AT, PROTAGONIST, '本场人物（3 位）：阿澜、白榆、岑舟']) {
    assert.ok(readQ.detail.includes(token), `${label} 读许可 detail 应含：${token}`);
  }
  for (const entry of ALL_ENTRIES) {
    assert.equal(readQ.detail.includes(entry.text), false, `${label} 读许可 detail 不得先泄露正文：${entry.text}`);
  }
  assert.equal(readQ.detail.includes('修订：'), false);
  assert.equal(readQ.detail.includes('sha256:'), false);

  assert.ok(briefQ.detail.includes('【本场开场提案 · 作者确认前请逐人逐条核对】'));
  assert.ok(briefQ.detail.includes(`来源（工作区相对路径）：${MD_PATH}`));
  assert.ok(briefQ.detail.includes(`修订：${proposed.source.revision}`));
  assert.ok(briefQ.detail.includes('本场人物（3 位）：阿澜、白榆、岑舟'));
  assert.ok(briefQ.detail.includes('材料区分：已定 12 / 主笔提议 6 / 传闻 0 / 未知 0'));
  assert.equal((briefQ.detail.match(/文本：/g) ?? []).length, 18, `${label} 18 条逐条展示`);
  assert.equal((briefQ.detail.match(/引文：「/g) ?? []).length, 12, `${label} 12 条 fixed 引文`);
  assert.equal((briefQ.detail.match(/引文：（无）/g) ?? []).length, 6, `${label} 6 条 proposal 无引文`);
  assert.equal(briefQ.detail.includes('引文：「」'), false, `${label} 空 quote 不得展示成引文`);
  for (const token of ['heard=', 'origin=', 'sourceKnown=', 'meaningKnown=', 'belief=',
    'debtKind=', 'role=', 'counterparty=', 'status=']) {
    assert.equal(briefQ.detail.includes(token), false, `${label} 跨类中性默认不得进入提案确认：${token}`);
  }
  let cursor = -1;
  for (const entry of DETAIL_ORDER) {
    const at = briefQ.detail.indexOf(entry.text, cursor + 1);
    assert.ok(at > cursor, `${label} 提案 detail 应按逐人逐条顺序展示：${entry.text}`);
    cursor = at;
  }
  const blocks = briefQ.detail.split(/\n━━ 第 \d+ 位人物：/u).slice(1);
  assert.equal(blocks.length, 3, `${label} 提案 detail 应逐人分 3 段`);
  for (let index = 0; index < NAMES.length; index += 1) {
    const name = NAMES[index];
    const head = `${name}${name === PROTAGONIST ? '（本场主角）' : ''} ━━`;
    assert.ok(blocks[index].startsWith(head), `${label} 第 ${index + 1} 段应以「${head}」开头`);
    assert.equal((blocks[index].match(/文本：/g) ?? []).length, 6, `${label} ${name} 应展示 6 条`);
    assert.equal((blocks[index].match(/引文：「/g) ?? []).length, 4, `${label} ${name} 应有 4 条引文`);
    assert.equal((blocks[index].match(/引文：（无）/g) ?? []).length, 2, `${label} ${name} 应有 2 条无引文`);
    for (const entry of LIFE.get(name)) {
      assert.ok(blocks[index].includes(entry.text), `${label} ${name} 的提案应含：${entry.text}`);
    }
  }
  assert.ok(actorsQ.detail.startsWith(
    '本场 3 人；最多 2 拍（第二拍可不发生）；额外模型调用上限 6 次（每人每拍最多一次）。'),
  `${label} actors 费用确认应如实写 3 人/2 拍/6 次上限`);
  for (const token of [
    '会为每个人物单独唤醒演员并产生额外模型调用和费用',
    '不写入正文、正式状态、账本或试读进度',
    '取消则不派发、不创建演员预设',
    '本场不能为得到不同回答反复重抽',
  ]) assert.ok(actorsQ.detail.includes(token), `${label} actors detail 应含：${token}`);

  // propose 回执（含 briefId / revision / 逐人提案 cast）。
  assert.equal(proposed.action, 'propose');
  assert.equal(proposed.formalStateWritten, false);
  assert.equal(proposed.mode, 'opening');
  assert.match(proposed.briefId, /^entry-brief-[0-9a-f]{24}$/);
  assert.equal(proposed.source.kind, 'markdown');
  assert.equal(proposed.source.path, MD_PATH);
  assert.match(proposed.source.revision, /^sha256:[0-9a-f]{64}$/);
  assert.equal(proposed.source.owner, OWNER);
  assert.equal(proposed.source.cutoff, CUTOFF);
  assert.equal(proposed.at, AT);
  assert.equal(proposed.protagonist, PROTAGONIST);
  assert.deepEqual(proposed.locked, [...LOCKED]);
  assert.deepEqual(proposed.reserved, [...RESERVED]);
  assert.deepEqual(proposed.cast, NAMES.map(name => ({ name, doing: expectedDoing(name) })),
    `${label} 逐人提案 cast 应逐人给出 name 与 doing`);
  assert.deepEqual(proposed.basisCounts, { fixed: 12, proposal: 6, rumor: 0, unknown: 0 });
  assert.equal(proposed.peopleCount, 3);
  assert.equal(proposed.maxBeats, 2);
  assert.equal(proposed.maxCalls, 6);

  // 第一拍回执与候选：只按已确认 3 人派发，不按 people 参数另加人。
  assert.equal(first.action, 'rehearse');
  assert.equal(first.formalStateWritten, false);
  assert.equal(first.briefId, proposed.briefId);
  assert.equal(first.dispatched, 3);
  assert.deepEqual(first.dispatch, {
    runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(first.retainable, []);
  assert.equal(first.peopleCount, 3);
  assert.equal(first.maxBeats, 2);
  assert.equal(first.maxCalls, 6);
  assert.deepEqual(first.rows.map(row => row.actor), [...NAMES]);
  const firstRows = new Map(first.rows.map(row => [row.actor, row]));
  for (const [actor, expected] of [
    ['阿澜', ['act', ACT_1]],
    ['白榆', ['speak', SPEECH_1]],
    ['岑舟', ['speak', SPEECH_2]],
  ]) {
    const row = firstRows.get(actor);
    assert.equal(row.state, 'candidate', `${label} ${actor} 第一拍应为候选`);
    assert.equal(row.outcome, expected[0], `${label} ${actor} 第一拍 outcome`);
    assert.equal(row.text, expected[1], `${label} ${actor} 第一拍候选文本`);
    assert.match(row.ref, /^entry-beat-[0-9a-f]{16}$/, `${label} ${actor} 第一拍 ref 形状`);
  }

  // 第二拍回执与候选：retainable 只来自明选第一拍 ref；岑舟沉默不冒充候选。
  assert.equal(second.action, 'respond');
  assert.equal(second.formalStateWritten, false);
  assert.equal(second.briefId, proposed.briefId);
  assert.equal(second.briefId, first.briefId);
  assert.equal(second.dispatched, 6);
  assert.deepEqual(second.dispatch, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(second.retainable, flow.respondPayload.selected,
    `${label} retainable 应是本次明选的第一拍 ref（按选择顺序）`);
  assert.equal(second.peopleCount, 3);
  assert.equal(second.maxBeats, 2);
  assert.equal(second.maxCalls, 6);
  assert.deepEqual(second.rows.map(row => row.actor), [...NAMES]);
  const secondRows = new Map(second.rows.map(row => [row.actor, row]));
  assert.equal(secondRows.get('阿澜').state, 'candidate');
  assert.equal(secondRows.get('阿澜').outcome, 'act');
  assert.equal(secondRows.get('阿澜').text, SECOND_ACT);
  assert.match(secondRows.get('阿澜').ref, /^entry-beat-[0-9a-f]{16}$/);
  assert.equal(secondRows.get('白榆').state, 'candidate');
  assert.equal(secondRows.get('白榆').outcome, 'speak');
  assert.equal(secondRows.get('白榆').text, SECOND_SPEECH);
  assert.match(secondRows.get('白榆').ref, /^entry-beat-[0-9a-f]{16}$/);
  assert.deepEqual(secondRows.get('岑舟'), { actor: '岑舟', state: 'silent' });

  // 逐人实际收到的 packet / prompt：只拿本人 life，两拍内容真实落地。
  for (const actor of NAMES) assertFirstBeatContent(stage, actor);
  assertSecondBeatContent(stage);

  // 派发、读源、execute 与零写盘计数。
  assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES, ...NAMES],
    `${label} 两拍各按已确认 3 人顺序各派一次`);
  assert.equal(stage.starts.length, 6);
  assert.equal(stage.prompts.length, 6);
  assert.equal(stage.replies.length, 6);
  assert.ok(reads.length > 0, `${label} 应确实读过来源`);
  assert.ok(stage.resolveCalls.length >= 1, `${label} 两拍应确实进入过模型配置解析`);
  assert.equal(probe.count, 4, `${label} propose/rehearse/respond/discard 各一次 execute，无自动重试`);
  assert.deepEqual(
    [...new Set(stage.ledger.filter(entry => entry.kind === 'tool').map(entry => entry.name))],
    ['writing_entry_scene'], `${label} 不得隐式降级调用其他写稿工具`,
  );
  assert.equal(stage.bookRows(), 0, `${label} 不建书位`);
  assert.equal(reads.length >= 1, true);
  assert.deepEqual(await snapshotState(stage), before, `${label} 全链零写盘、零稳定行`);

  // 作者可见 render 与回执对应。
  assert.ok(flow.renders.propose.includes('本场入场提案已由作者确认'));
  assert.ok(flow.renders.propose.includes(MD_PATH));
  assert.ok(flow.renders.propose.includes(proposed.source.revision));
  assert.ok(flow.renders.propose.includes('材料计数：已定 12 / 提议 6 / 传闻 0 / 未知 0'));
  assert.ok(flow.renders.rehearse.includes('第一拍已返回候选'));
  assert.ok(flow.renders.rehearse.includes(ACT_1) && flow.renders.rehearse.includes(SPEECH_1)
    && flow.renders.rehearse.includes(SPEECH_2));
  assert.ok(flow.renders.respond.includes('第二拍已返回候选'));
  assert.ok(flow.renders.respond.includes(SECOND_ACT) && flow.renders.respond.includes(SECOND_SPEECH));
  assert.ok(flow.renders.discard.includes('已丢弃'));
}

/** 从 schemaChecks 的展示 label 取动作名（去掉「稀疏/全字段」与括号说明，只比动作序列）。 */
function schemaCheckActions(flow) {
  return flow.schemaChecks.map(check => check.label
    .replace(/^(全字段|稀疏)\s*/u, '')
    .replace(/（.*$/u, '')
    .trim());
}

/** 稀疏 vs 全字段：同一输入语义应逐段一致（ref 随机值单独归一比较）。 */
function assertSparseFullEquivalent(sparse, full) {
  const sparseMap = refMaps(sparse.first.rows, sparse.second.rows);
  const fullMap = refMaps(full.first.rows, full.second.rows);

  assert.deepEqual(full.proposed, sparse.proposed,
    '全字段与稀疏 propose 回执（briefId/revision/basisCounts/cast…）应逐字段一致');
  assert.equal(full.proposed.briefId, sparse.proposed.briefId, 'briefId 应逐字相同');
  assertSameQuestions('四动作链 sparse vs full', sparse.asked, full.asked);
  assert.deepEqual(full.answers, sparse.answers, '三问作者实际选择应一致');
  assert.deepEqual(normalizeOutcome(full.first, fullMap), normalizeOutcome(sparse.first, sparseMap),
    '第一拍回执（rows/retainable/dispatch）应一致');
  assert.deepEqual(normalizeOutcome(full.second, fullMap), normalizeOutcome(sparse.second, sparseMap),
    '第二拍回执（rows/retainable/dispatch）应一致');
  assert.deepEqual(full.discard, sparse.discard, 'discard 回执应一致');
  assert.equal(full.schemaChecks.length, 4, '全字段链应四步各过一次登记声明校验');
  assert.deepEqual(schemaCheckActions(full), ['propose', 'rehearse', 'respond', 'discard'],
    '全字段链的登记声明校验动作顺序应为 propose→rehearse→respond→discard');
  assert.deepEqual(schemaCheckActions(full), schemaCheckActions(sparse),
    '两路四动作的登记声明校验步骤应按动作一一对应（label 形状不同不算差异）');

  for (const actor of NAMES) {
    assert.deepEqual(full.firstPackets[actor], sparse.firstPackets[actor],
      `第一拍 ${actor} 整份 packet 应逐字段一致`);
    assertSameText(`第一拍 ${actor} 完整 prompt`, sparse.firstPrompts[actor], full.firstPrompts[actor]);
    assert.deepEqual(full.secondPackets[actor], sparse.secondPackets[actor],
      `第二拍 ${actor} 整份 packet 应逐字段一致`);
    assertSameText(`第二拍 ${actor} 完整 prompt`, sparse.secondPrompts[actor], full.secondPrompts[actor]);
  }
  for (const key of ['propose', 'rehearse', 'respond', 'discard']) {
    assertSameText(`render ${key}（sparse vs full）`,
      replaceRefs(sparse.renders[key], sparseMap),
      replaceRefs(full.renders[key], fullMap));
  }
}

/* ========================================================================== */
/* 052-AD0 材料 / 校验器自检（初始即绿）                                        */
/* ========================================================================== */

test('052-AD0 自检：校验器覆盖 type/properties/required/additionalProperties/items(递归)/enum/minItems/maxItems/minLength/maxLength；真实登记声明基础形状与全字段信封齐全', async t => {
  // 合成材料：3 人×6=18 条；12 条 fixed 逐字引文、6 条 proposal；full 每条 13 键。
  assert.equal(NAMES.length, 3);
  assert.equal(ALL_ENTRIES.length, 18);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'fixed').length, 12);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'proposal').length, 6);
  assert.equal(ALL_ENTRIES.filter(entry => entry.basis === 'proposal' && entry.quote !== undefined).length, 0);
  for (const entry of ALL_ENTRIES) {
    assert.ok(entry.text.length > 0);
    assert.ok(MD_TEXT.includes(entry.text), `Markdown 应含合成台账句：${entry.text}`);
    if (entry.basis === 'fixed') assert.equal(entry.quote, entry.text, 'fixed 的 quote 应逐字等于台账句');
  }
  assert.deepEqual([...new Set(ALL_ENTRIES.map(entry => entry.kind))].sort(),
    ['doing', 'feeling', 'history', 'plan']);
  for (const name of NAMES) {
    const entries = LIFE.get(name);
    assert.equal(entries.length, 6);
    assert.equal(entries.filter(entry => entry.kind === 'history').length, 2);
    assert.equal(entries.filter(entry => entry.kind === 'feeling').length, 1);
    assert.equal(entries.filter(entry => entry.kind === 'plan').length, 1);
    assert.equal(entries.filter(entry => entry.kind === 'doing').length, 2);
    for (const entry of lifeFor('full', name)) {
      assert.deepEqual(Object.keys(entry), FULL_FIELDS, '全字段 life 每条应恰 13 键（按声明顺序）');
      assert.equal(entry.debtKind, 'debt');
      assert.equal(entry.role, 'debtor');
      assert.equal(entry.heard, 'whole');
      assert.equal(entry.origin, 'unknown');
      assert.equal(entry.sourceKnown, false);
      assert.equal(entry.meaningKnown, false);
      assert.equal(entry.belief, 'unknown');
      assert.equal(entry.counterparty, '');
      assert.equal(entry.status, 'open');
      assert.equal(entry.quote, entry.basis === 'fixed' ? entry.text : '');
    }
  }
  assert.equal(Object.keys(lifeFor('sparse', '阿澜')[0]).length, 4, '稀疏 fixed 只带 kind/text/basis/quote');
  assert.equal(Object.keys(lifeFor('sparse', '阿澜')[1]).length, 3, '稀疏 proposal 只带 kind/text/basis');
  for (const entry of ALL_ENTRIES) {
    assert.equal(RESERVED.some(item => item.length >= 4 && (entry.text.includes(item) || item.includes(entry.text))), false,
      `保留事项不得与任何 life 文本重叠：${entry.text}`);
  }

  // 自写校验器自检：确保每个要求的 JSON Schema 关键词都被真实检查且返回带路径原文。
  const sampleSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'mode', 'tags'],
    properties: {
      name: { type: 'string', minLength: 2, maxLength: 4 },
      mode: { type: 'string', enum: ['a', 'b'] },
      tags: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['k'],
          properties: { k: { type: 'string' } },
        },
      },
      optional: { type: ['string', 'null'] },
      count: { type: 'integer' },
    },
  };
  const valid = { name: '阿澜', mode: 'a', tags: [{ k: 'x' }], optional: null, count: 2 };
  assert.deepEqual(validateAgainstSchema(valid, sampleSchema), [], '校验器：合法样本应为空错误');
  const invalidCases = [
    ['required 缺 name', { mode: 'a', tags: [{ k: 'x' }] }, 'required'],
    ['additionalProperties 多键', { ...valid, extra: 1 }, 'additionalProperties'],
    ['type 错（name 为数字）', { ...valid, name: 7 }, 'type'],
    ['type 数组含 null 合法、数字不合法', { ...valid, optional: 7 }, 'type'],
    ['enum 非允许值', { ...valid, mode: 'z' }, 'enum'],
    ['minItems 0 项', { ...valid, tags: [] }, 'minItems'],
    ['maxItems 3 项', { ...valid, tags: [{ k: 'x' }, { k: 'y' }, { k: 'z' }] }, 'maxItems'],
    ['minLength 过短', { ...valid, name: '阿' }, 'minLength'],
    ['maxLength 过长', { ...valid, name: '阿澜澜澜澜' }, 'maxLength'],
    ['items 递归：子对象缺 required k', { ...valid, tags: [{ k: 'x' }, { bad: 1 }] }, 'required'],
    ['items 递归：子对象 k 类型错', { ...valid, tags: [{ k: 7 }] }, 'type'],
  ];
  for (const [label, value, keyword] of invalidCases) {
    const errors = validateAgainstSchema(value, sampleSchema);
    assert.ok(errors.length > 0, `校验器应拒绝：${label}`);
    assert.ok(errors.join(' | ').includes(keyword), `校验器错误原文应含关键词 ${keyword}：${JSON.stringify(errors)}`);
  }
  const nested = validateAgainstSchema({ ...valid, tags: [{ k: 7 }] }, sampleSchema);
  assert.ok(nested.some(error => error.includes('$.tags[0].k')), `items 应递归到子路径：${JSON.stringify(nested)}`);
  assert.deepEqual(validateAgainstSchema({ ...valid, optional: '文字' }, sampleSchema), [],
    '校验器应接受 type 数组中的 string');

  // 真实登记声明基础形状（不复制 schema；只读 host.registered 的真实 tool.parameters）。
  const stage = await makeStage(t);
  const tool = registeredTool(stage);
  assert.equal(tool.name, ENTRY);
  const schema = tool.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['action']);
  assert.deepEqual(Object.keys(schema.properties).sort(), [...ENVELOPE_KEYS].sort(),
    '普通注册顶层参数应恰 15 个');
  assert.deepEqual(schema.properties.action.enum, ['propose', 'rehearse', 'respond', 'discard']);
  const peopleSchema = schema.properties.people;
  assert.equal(peopleSchema.type, 'array');
  assert.equal(peopleSchema.maxItems, 8);
  assert.deepEqual(peopleSchema.items.required, ['name', 'life']);
  assert.equal(peopleSchema.items.additionalProperties, false);
  const lifeItem = peopleSchema.items.properties.life.items;
  assert.equal(lifeItem.additionalProperties, false);
  assert.deepEqual(lifeItem.required, ['kind', 'text', 'basis']);
  assert.deepEqual(Object.keys(lifeItem.properties).sort(), [
    'basis', 'belief', 'counterparty', 'debtKind', 'heard', 'kind', 'meaningKnown', 'origin',
    'quote', 'role', 'sourceKnown', 'status', 'text',
  ], '普通注册的 life 条目应为 13 个字段');

  // 当前即绿：稀疏四动作 + 全字段 propose 应过登记声明（全字段后续 people=[] 的红在 AD2/AD4）。
  assert.deepEqual(validateAgainstSchema(sparseProposeArgs(), schema), [], '稀疏 propose 应过登记声明');
  assert.deepEqual(validateAgainstSchema(fullProposeArgs(), schema), [], '全字段 propose 应过登记声明');
  assert.deepEqual(validateAgainstSchema({ action: 'rehearse' }, schema), [], '稀疏 rehearse 应过登记声明');
  assert.deepEqual(validateAgainstSchema({
    action: 'respond', selected: ['entry-beat-0123456789abcdef'], deliveries: [], changes: [],
  }, schema), [], '稀疏 respond 应过登记声明');
  assert.deepEqual(validateAgainstSchema({ action: 'discard' }, schema), [], '稀疏 discard 应过登记声明');

  // 结构上全字段信封恰 15 键（不依赖 schema 是否已修）。
  assertFullEnvelope(fullProposeArgs(), '全字段 propose', PROPOSE_POPULATED);
  assertFullEnvelope(fullEnvelope('rehearse'), '全字段 rehearse', []);
  assertFullEnvelope(fullEnvelope('respond'), '全字段 respond', []);
  assertFullEnvelope(fullEnvelope('discard'), '全字段 discard', []);
  assert.equal(Object.keys(sparseProposeArgs()).length, 10, '稀疏 propose 只带用到的 10 个顶层键');
  assert.equal(Object.keys({ action: 'rehearse' }).length, 1, '稀疏 rehearse 只带 action（省略 people）');
});

/* ========================================================================== */
/* 052-AD1 初始红：全字段 rehearse 的 people 候选矩阵无「合规且可执行」解       */
/* ========================================================================== */

test('052-AD1 初始红：3 人全字段提案后，全字段 rehearse 的 people 三候选不存在「登记声明合规且实际执行成功」者（无合规可执行解）', async t => {
  const candidateSpecs = [
    {
      label: 'people=[]（空名单）',
      people: [],
      source: '原名单为空：执行器应视为可忽略空占位，但登记声明 minItems:1 会先拒',
    },
    {
      label: 'people=[原名单第一人, life:[]]（单项）',
      people: [{ name: NAMES[0], life: [] }],
      source: '原异常输入：只含原名单第一人且 life:[]',
    },
    {
      label: 'people=[{name:"", life:[]}]（空名单项）',
      people: [{ name: '', life: [] }],
      source: '原异常输入：单项 {name:"",life:[]}',
    },
  ];
  const records = [];
  for (const spec of candidateSpecs) {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    stage.actorReply = syntheticReplies();

    // 前提：3 人全字段提案已由作者确认（读许可 + 提案确认）。
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    const proposeUsed = fullProposeArgs();
    assert.deepEqual(declaredSchemaErrors(stage, proposeUsed), [],
      '前提：3 人全字段 propose 应过登记声明');
    const proposed = await stage.entry('propose', proposeUsed);
    assert.equal(proposed.ok, true, `前提：3 人全字段提案应成功：${JSON.stringify(proposed).slice(0, 900)}`);

    // 全字段 rehearse：15 键齐全、projectDir='.'、除 people 外全空占位。
    const rehearseArgs = fullEnvelope('rehearse', { people: spec.people });
    assert.equal(Object.keys(rehearseArgs).length, 15, '全字段 rehearse 应恰 15 个顶层键');
    assert.equal(rehearseArgs.projectDir, '.');
    const schemaErrors = declaredSchemaErrors(stage, rehearseArgs);
    const schemaValid = schemaErrors.length === 0;

    stage.queueConfirm('entry-scene-actors');
    const outcome = await attempt(() => stage.entry('rehearse', rehearseArgs));
    const executed = !outcome.threw && outcome.result?.ok === true;
    const outcomeText = rejectionText(outcome);
    const record = {
      label: spec.label,
      source: spec.source,
      schemaValid,
      schemaErrors,
      executed,
      threw: outcome.threw,
      errorName: outcome.threw ? outcome.error.name : undefined,
      outcomeText,
      asks: stage.host.asks.map(request => singleQuestion(request).id),
      starts: stage.starts.map(call => call.actor),
      stage,
      before,
      reads,
      probe,
      result: outcome.threw ? undefined : outcome.result,
    };
    records.push(record);
    t.diagnostic(`[052-AD1] ${spec.label}：登记声明合规=${schemaValid}；schema 违规=${JSON.stringify(schemaErrors)}；`
      + `执行成功=${executed}；执行器原文=${outcomeText}`);
  }

  // 对照（当前即绿）：省略 people 的稀疏 rehearse 既过登记声明又能实际执行；证明执行器本身可用。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    instrumentReads(stage);
    const probe = instrumentExecute(stage);
    stage.actorReply = syntheticReplies();
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    assert.equal((await stage.entry('propose', fullProposeArgs())).ok, true, '对照：提案应成功');
    stage.queueConfirm('entry-scene-actors');
    const sparseArgs = { action: 'rehearse', projectDir: '.' };
    assert.deepEqual(declaredSchemaErrors(stage, sparseArgs), [], '对照：省略 people 的 rehearse 应过登记声明');
    const sparse = await stage.entry('rehearse', sparseArgs);
    assert.equal(sparse.ok, true, `对照：省略 people 的 rehearse 应实际执行成功：${JSON.stringify(sparse).slice(0, 800)}`);
    assert.deepEqual(stage.starts.map(call => call.actor), [...NAMES], '对照：仍只派发已确认 3 人');
    assert.equal(probe.count, 2, '对照：propose + rehearse 各一次 execute');
    assert.deepEqual(await snapshotState(stage), before, '对照：零写盘');
    t.diagnostic(`[052-AD1] 对照（省略 people）：登记声明合规=true；执行成功=true；starts=${stage.starts.length}`);
  }

  // 每个候选都必须先经自写校验器（不是只直接调 execute）。
  for (const record of records) {
    assert.ok(Array.isArray(record.schemaErrors), '每个候选都应先产出登记声明校验结果');
  }

  // 不变量（当前与修后都成立）：
  // 1) 空名单 [] 的“执行器可过”事实：能到演员费用确认并只派发已确认 3 人，零写盘。
  const emptyRecord = records[0];
  assert.equal(emptyRecord.executed, true,
    `people=[] 应被执行器当作空占位并实际执行成功：${emptyRecord.outcomeText}`);
  assert.equal(emptyRecord.threw, false);
  assert.equal(emptyRecord.result.dispatched, 3, 'people=[] 执行成功时也只按已确认 3 人派发');
  assert.deepEqual(emptyRecord.starts, [...NAMES], '演员只按已确认 3 人');
  assert.deepEqual(emptyRecord.asks, ['entry-scene-read', 'entry-scene-brief', 'entry-scene-actors'],
    'people=[] 执行路径应先到演员费用确认');
  assert.equal(emptyRecord.probe.count, 2);
  assert.deepEqual(await snapshotState(emptyRecord.stage), emptyRecord.before, 'people=[] 成功第一拍也不写盘');

  // 2) 两份非空 people 原异常输入：执行器拒绝名单变更（不论 schema 是否合规），零提问/零派发/零写盘。
  for (const record of records.slice(1)) {
    assert.equal(record.threw, true,
      `${record.label} 必须被原执行器拒绝（不得当可忽略）：${record.outcomeText}`);
    assert.equal(record.errorName, 'ToolArgsError', `${record.label} 应抛 ToolArgsError`);
    assert.ok(record.outcomeText.includes('rehearse') && record.outcomeText.includes('people'),
      `${record.label} 执行器原文应点名 rehearse/people：${record.outcomeText}`);
    assert.deepEqual(record.asks, ['entry-scene-read', 'entry-scene-brief'],
      `${record.label} 应在演员费用确认前被拒`);
    assert.deepEqual(record.starts, [], `${record.label} 不得派发`);
    assert.equal(record.probe.count, 2,
      `${record.label} 应只经 propose 成功 + 一次被拒 rehearse（无自动重试）`);
    assert.deepEqual(await snapshotState(record.stage), record.before, `${record.label} 拒绝零副作用`);
  }

  // 核心红断言：通过条件 = 存在至少一个「登记声明合规且实际执行成功」的全字段后续 people 取值。
  const winners = records.filter(record => record.schemaValid && record.executed);
  const matrixText = records.map(record => [
    `  - ${record.label}`,
    `      登记声明合规=${record.schemaValid}；schema 违规原文=${JSON.stringify(record.schemaErrors)}`,
    `      实际执行成功=${record.executed}；执行器原文=${record.outcomeText}`,
  ].join('\n')).join('\n');
  t.diagnostic(`[052-AD1] 全字段 rehearse people 矩阵：\n${matrixText}`);
  assert.ok(winners.length >= 1,
    '[052-AD1] 当前不存在「登记声明合规且实际执行成功」的全字段 rehearse people 取值（合规且可执行解 = 0）：\n'
    + `${matrixText}\n`
    + '  => people=[] 被登记声明 minItems:1 拒；单项 people 被原执行器拒（不接受非空 people）；无同时合规可执行解。');

  // 修好后：唯一合规又可执行的取值应是 people=[]；空名单声明不再被 minItems 拒。
  assert.deepEqual(winners.map(record => record.label), ['people=[]（空名单）'],
    '修好后唯一合规且可执行的全字段 rehearse people 取值应为精确 []');
  assert.equal(records[0].schemaValid, true,
    `people=[] 应过登记声明（不再因 minItems 被拒）；实际违规：${JSON.stringify(records[0].schemaErrors)}`);
});

/* ========================================================================== */
/* 052-AD2 登记声明与模型可见说明（初始红）                                     */
/* ========================================================================== */

test('052-AD2 登记声明与模型可见说明：people 对 [] 不再有 minItems 冲突；action/people/工具说明写清 people 只属 propose（1–8 人），rehearse/respond/discard 省略或精确 []、不得带人改名单', async t => {
  const stage = await makeStage(t);
  const tool = registeredTool(stage);
  const schema = tool.parameters;
  const peopleSchema = schema.properties.people;
  // 先把三处说明的当前缺口记入红日志（便于修复对齐），再断言声明本身。
  const descriptionChecks = [
    ['action.description', schema.properties.action.description],
    ['people.description', peopleSchema.description],
    ['tool.description', tool.description],
  ];
  const descriptionReport = descriptionChecks.map(([name, text]) => ({ name, missing: missingPeopleScopeTokens(text), text }));
  t.diagnostic(`[052-AD2] 当前说明缺失关键词：${JSON.stringify(descriptionReport.map(item => ({ name: item.name, missing: item.missing })))}；`
    + `people.minItems=${String(peopleSchema.minItems)}`);

  assert.equal(schema.additionalProperties, false, '顶层 schema 仍 additionalProperties:false');
  assert.deepEqual(schema.required, ['action']);
  assert.deepEqual(schema.properties.action.enum, ['propose', 'rehearse', 'respond', 'discard']);
  assert.equal(peopleSchema.type, 'array');
  assert.equal(peopleSchema.maxItems, 8, 'people 声明仍保留 maxItems:8（propose 的 1–8 人上限不变）');

  // 1) people 声明对 [] 不再有 minItems 冲突。
  const minItems = peopleSchema.minItems;
  assert.ok(minItems === undefined || minItems === 0,
    `people 声明不得再对 [] 设 minItems 冲突；实际 minItems=${String(minItems)}（应移除或为 0）`);
  const fullRehearse = fullEnvelope('rehearse');
  assert.deepEqual(validateAgainstSchema(fullRehearse, schema), [],
    '全字段 rehearse（people=[]）应过登记声明');
  assert.deepEqual(validateAgainstSchema(fullEnvelope('respond'), schema), [],
    '全字段 respond（people=[]）应过登记声明');
  assert.deepEqual(validateAgainstSchema(fullEnvelope('discard'), schema), [],
    '全字段 discard（people=[]）应过登记声明');
  const proposeEmpty = fullEnvelope('propose', {
    sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
    protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED], people: [],
  });
  assert.deepEqual(validateAgainstSchema(proposeEmpty, schema), [],
    'people=[] 在声明层应为空数组合法（1–8 人由 propose 执行层继续拒绝 0 人）');
  const ninePeople = [...NAMES, '丁一', '戊二', '己三', '庚四', '辛五', '壬六'].map(name => ({ name, life: [] }));
  const nineArgs = fullEnvelope('propose', {
    sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
    protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED], people: ninePeople,
  });
  const nineErrors = validateAgainstSchema(nineArgs, schema);
  assert.ok(nineErrors.some(error => error.includes('maxItems')),
    `9 人应超出 people.maxItems:8 的登记声明：${JSON.stringify(nineErrors)}`);

  // 2) 模型可见的三处说明：action.description、people.description、tool.description。
  for (const item of descriptionReport) {
    assert.deepEqual(item.missing, [],
      `${item.name} 应明确 people 只属于 propose（1–8 人），rehearse/respond/discard 必须省略或传精确 []、不得带人改名单；`
      + `缺少关键词：${JSON.stringify(item.missing)}；原文：${item.text}`);
  }
  t.diagnostic(`[052-AD2] action.description 长度=${schema.properties.action.description.length}；`
    + `people.description=${peopleSchema.description}；tool.description 长度=${tool.description.length}；`
    + `people.minItems=${String(minItems)}；maxItems=${peopleSchema.maxItems}`);
});

/* ========================================================================== */
/* 052-AD3 稀疏四动作链（当前即绿）                                             */
/* ========================================================================== */

test('052-AD3 稀疏四动作链：propose→rehearse→respond→discard 每步先过登记声明再实际执行到预期；省略 people、0 写盘', async t => {
  const sparse = await runChain(t, 'sparse');
  await assertChainContent(sparse);
  assert.equal(Object.hasOwn(sparse.proposeUsed, 'reach'), false, '稀疏 propose 不补 reach');
  assert.equal(Object.hasOwn(sparse.rehearseUsed, 'people'), false, '稀疏 rehearse 必须省略 people');
  assert.equal(Object.hasOwn(sparse.respondUsed, 'people'), false, '稀疏 respond 必须省略 people');
  assert.equal(Object.hasOwn(sparse.discardUsed, 'people'), false, '稀疏 discard 必须省略 people');
  t.diagnostic(`[052-AD3] 稀疏四动作：schemaChecks=${sparse.schemaChecks.length}/4 全过；`
    + `briefId=${sparse.proposed.briefId}；starts=${sparse.stage.starts.length}；`
    + `dispatched=${sparse.first.dispatched}/${sparse.second.dispatched}；asks=${sparse.asked.length}`);
});

/* ========================================================================== */
/* 052-AD4 全字段四动作链（初始红）：people=[] 必须与登记声明相容               */
/* ========================================================================== */

test('052-AD4 全字段四动作链：people=[] 的 rehearse/respond/discard 与 propose 同过登记声明并实际到预期；sparse vs full 逐段一致、0 写盘', async t => {
  const sparse = await runChain(t, 'sparse');
  await assertChainContent(sparse);
  const full = await runChain(t, 'full');
  await assertChainContent(full);

  assert.equal(full.rehearseUsed.people.length, 0, '全字段 rehearse 的 people 必须精确 []');
  assert.equal(full.respondUsed.people.length, 0, '全字段 respond 的 people 必须精确 []');
  assert.equal(full.discardUsed.people.length, 0, '全字段 discard 的 people 必须精确 []');
  assert.ok(Array.isArray(full.rehearseUsed.people));
  assert.deepEqual(full.schemaChecks.map(check => check.label), [
    '全字段 propose',
    '全字段 rehearse（全字段 people=[]）',
    '全字段 respond（全字段 people=[]）',
    '全字段 discard（全字段 people=[]）',
  ], '全字段四动作应逐一谓登记声明校验');

  assertSparseFullEquivalent(sparse, full);
  t.diagnostic(`[052-AD4] 全字段四动作：schemaChecks=${full.schemaChecks.length}/4 全过；`
    + `briefId=${full.proposed.briefId}；starts=${full.stage.starts.length}；`
    + `dispatched=${full.first.dispatched}/${full.second.dispatched}；asks=${full.asked.length}；`
    + `retainable=${full.second.retainable.length}`);
});

/* ========================================================================== */
/* 052-AD5 propose 边界保持（当前即绿，修后仍须绿）                              */
/* ========================================================================== */

test('052-AD5 propose 边界保持：0/9 人执行仍拒、3 人空 life 合法、protagonist/重名/reach 边界不变，零副作用', async t => {
  // (1) propose people=[]：执行层仍须拒（1–8 人下限不因声明去掉 minItems 而消失）。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED], people: [],
    });
    assertFullEnvelope(args, '0 人 propose 全字段信封', PROPOSE_POPULATED.filter(key => key !== 'people'));
    const schemaErrors = declaredSchemaErrors(stage, args);
    t.diagnostic(`[052-AD5] propose people=[]：schemaErrors=${JSON.stringify(schemaErrors)}`);
    const outcome = await attempt(() => stage.entry('propose', args));
    const text = rejectionText(outcome);
    assert.equal(outcome.threw, false, `propose people=[] 应返回业务拒绝而非抛错：${text}`);
    assert.equal(outcome.result.ok, false, `propose people=[] 执行仍应拒：${text}`);
    assert.equal(outcome.result.code, 'entry_scene_invalid', `propose people=[] 应为 entry_scene_invalid：${text}`);
    assert.equal(stage.host.asks.length, 0, '0 人 propose 不得先提问');
    assert.equal(reads.length, 0, '0 人 propose 不得读源');
    assert.equal(stage.starts.length, 0, '0 人 propose 不得派发');
    assert.equal(probe.count, 1, '0 人 propose 只一次 execute，无自动重试');
    assert.equal(stage.bookRows(), 0);
    assert.deepEqual(await snapshotState(stage), before, '0 人 propose 零副作用');
  }

  // (2) propose 9 人：执行层仍须拒（且声明 maxItems:8 仍有效）。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    const ninePeople = [...NAMES, '丁一', '戊二', '己三', '庚四', '辛五', '壬六'].map(name => ({ name, life: [] }));
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED], people: ninePeople,
    });
    const schemaErrors = declaredSchemaErrors(stage, args);
    assert.ok(schemaErrors.some(error => error.includes('maxItems')),
      `9 人应超出登记声明 people.maxItems:8：${JSON.stringify(schemaErrors)}`);
    const outcome = await attempt(() => stage.entry('propose', args));
    const text = rejectionText(outcome);
    assert.equal(outcome.threw, false, `9 人 propose 应返回业务拒绝：${text}`);
    assert.equal(outcome.result.ok, false, `9 人 propose 执行仍应拒：${text}`);
    assert.equal(outcome.result.code, 'entry_scene_invalid', `9 人 propose 应为 entry_scene_invalid：${text}`);
    assert.equal(stage.host.asks.length, 0, '9 人 propose 不得先提问');
    assert.equal(reads.length, 0, '9 人 propose 不得读源');
    assert.equal(stage.starts.length, 0);
    assert.equal(probe.count, 1);
    assert.deepEqual(await snapshotState(stage), before, '9 人 propose 零副作用');
  }

  // (3) 有人的空 life 仍合法：3 人 life 全空可到读许可→提案确认，零派发零写盘。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    stage.queueReadConfirm();
    stage.queueConfirm('entry-scene-brief');
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED],
      people: NAMES.map(name => ({ name, life: [] })),
    });
    assert.deepEqual(declaredSchemaErrors(stage, args), [], '3 人空 life 的 propose 应过登记声明');
    const proposed = await stage.entry('propose', args);
    assert.equal(proposed.ok, true, `3 人空 life 提案应合法：${JSON.stringify(proposed).slice(0, 1000)}`);
    assert.equal(proposed.peopleCount, 3);
    assert.deepEqual(proposed.cast, NAMES.map(name => ({ name })),
      '空 life 的逐人提案只列人名，不凭空造 doing');
    assert.deepEqual(proposed.basisCounts, { fixed: 0, proposal: 0, rumor: 0, unknown: 0 });
    assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
    const briefDetail = singleQuestion(stage.host.asks[1]).detail;
    assert.equal((briefDetail.match(/文本：/g) ?? []).length, 0, '空 life 提案不得凭空展示条目');
    assert.ok(briefDetail.includes('本场人物（3 位）：阿澜、白榆、岑舟'));
    assert.equal(stage.starts.length, 0, '空 life 提案仍不得派发');
    assert.ok(reads.length > 0, '空 life 的 Markdown 提案仍须先过读许可再读源');
    const discarded = await stage.entry('discard');
    assert.equal(discarded.ok, true);
    assert.equal(probe.count, 2);
    assert.deepEqual(await snapshotState(stage), before, '空 life 提案 + discard 零写盘');
  }

  // (4) protagonist 不在 people：拒且零副作用。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: '局外人', locked: [...LOCKED], reserved: [...RESERVED],
      people: NAMES.map(name => ({ name, life: [] })),
    });
    assert.deepEqual(declaredSchemaErrors(stage, args), [], 'protagonist 为字符串应过声明（语义由执行器拒）');
    const outcome = await attempt(() => stage.entry('propose', args));
    const text = rejectionText(outcome);
    assert.equal(outcome.threw, false, `protagonist 不在 people 应返回业务拒绝：${text}`);
    assert.equal(outcome.result.ok, false, `protagonist 不在 people 应拒：${text}`);
    assert.equal(outcome.result.code, 'entry_scene_invalid', `protagonist 边界应为 entry_scene_invalid：${text}`);
    assert.equal(stage.host.asks.length, 0);
    assert.equal(reads.length, 0);
    assert.equal(stage.starts.length, 0);
    assert.equal(probe.count, 1);
    assert.deepEqual(await snapshotState(stage), before, 'protagonist 边界拒绝零副作用');
  }

  // (5) 人物重名：仍拒。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED],
      people: [
        { name: '阿澜', life: [] },
        { name: '阿澜', life: [] },
        { name: '白榆', life: [] },
      ],
    });
    assert.deepEqual(declaredSchemaErrors(stage, args), [], '重名仍属结构合法输入，应由执行器拒');
    const outcome = await attempt(() => stage.entry('propose', args));
    const text = rejectionText(outcome);
    assert.equal(outcome.threw, false, `人物重名应返回业务拒绝：${text}`);
    assert.equal(outcome.result.ok, false, `人物重名应拒：${text}`);
    assert.ok(['entry_scene_invalid', 'entry_scene_conflict'].includes(outcome.result.code),
      `人物重名应为 entry_scene_invalid/conflict：${text}`);
    assert.equal(stage.host.asks.length, 0);
    assert.equal(reads.length, 0);
    assert.equal(stage.starts.length, 0);
    assert.equal(probe.count, 1);
    assert.deepEqual(await snapshotState(stage), before, '人物重名拒绝零副作用');
  }

  // (6) reach 指向场外之人：仍拒。
  {
    const stage = await makeDocsStage(t);
    const before = await snapshotState(stage);
    const reads = instrumentReads(stage);
    const probe = instrumentExecute(stage);
    const args = fullEnvelope('propose', {
      sourcePath: MD_PATH, owner: OWNER, cutoff: CUTOFF, at: AT, place: PLACE,
      protagonist: PROTAGONIST, locked: [...LOCKED], reserved: [...RESERVED],
      people: NAMES.map(name => ({ name, life: [] })),
      reach: [{ from: PROTAGONIST, to: '局外人', sight: true, hearing: 'clear' }],
    });
    assert.deepEqual(declaredSchemaErrors(stage, args), [], 'reach 结构合法，应由执行器拒场外人');
    const outcome = await attempt(() => stage.entry('propose', args));
    const text = rejectionText(outcome);
    assert.equal(outcome.threw, false, `reach 场外之人应返回业务拒绝：${text}`);
    assert.equal(outcome.result.ok, false, `reach 场外之人应拒：${text}`);
    assert.equal(outcome.result.code, 'entry_scene_invalid', `reach 场外之人应为 entry_scene_invalid：${text}`);
    assert.equal(stage.host.asks.length, 0);
    assert.equal(reads.length, 0);
    assert.equal(stage.starts.length, 0);
    assert.equal(probe.count, 1);
    assert.deepEqual(await snapshotState(stage), before, 'reach 边界拒绝零副作用');
  }
});
