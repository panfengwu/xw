/**
 * 0.2.52 第二次返修｜writing_entry_scene 四动作声明的「拒绝与权限反例」（成员 boundary-052）。
 *
 * 只经普通 apply（普通写作四开关 + entryScene:true）注册出的真实 writing_entry_scene：
 * 从真实工具对象的 `host.registered.get('writing_entry_scene').parameters` 取登记声明，
 * 用本文件自带的最小 JSON Schema 校验器先检查声明，再经真实 execute 执行。不 import 生产
 * 内部模块，不调用内部函数。宿主、材料、回包全部自造合成、脱敏、非作品正文；不联网、不调用
 * 真实模型；临时工作区由既有 support 夹具创建并清理。
 *
 * 背景：登记声明四动作共用一份 parameters，people 目前有 minItems:1；但 rehearse/respond/
 * discard 只接受省略 people 或精确 []（任何非空 people 都被执行器拒绝）。全字段后续
 * people=[] 虽过执行器，却不满足登记声明。本轮修复只改入口声明/说明、不放宽拒绝边界。
 *
 * 覆盖范围：
 *  S0  JSON Schema 校验器自检 + 普通 apply 真实登记声明形状（15 顶层键/people items 递归）。
 *  R1  【红】全字段后续 rehearse/respond/discard 的 people=[] 应满足登记声明并执行成功；
 *      全字段与稀疏 3 人两拍全链语义一致（briefId/题面/packet/prompt/rows/dispatch/discard）。
 *  R2  【红】全字段后续 people=[] 路径拒绝演员费用：声明合规、entry_scene_declined、
 *      0 派发 0 写盘；手动重确认后该路径仍可执行。
 *  N1  非空 people 在 rehearse/respond/discard 全拒（三份原异常 + 同名/错人/局外人/多人/
 *      非数组/非对象/缺字段/额外键等变体）；0 读取/提问/派发/写盘，不耗授权，状态保持，
 *      随后正常稀疏入口仍可执行，派发人员仍是已确认的 3 人。
 *  N2  其他错动作非空字段在 rehearse/respond/discard 仍拒，零副作用、不耗授权，随后正常继续。
 *  P1  propose 边界：0 人/9 人/重名/空名/主角不在 people 仍拒；1–8 人与有人的空 life 合法，
 *      3 人空 life 可到确认、可派发且只派发确认的 3 人。
 *  P2a/b/c 权限分开：拒读许可 0 readText；拒提案确认；稀疏拒演员费用 0 派发 0 写盘。
 *  F1  同 callId 重放只问一次/同回执，不同指纹/换动作 conflict，两拍上限第三拍 conflict，
 *      discard 后旧确认不复活。
 *  D1  【红】模型可见说明：action/people/工具 description 写清 people 只属 propose（1–8 人），
 *      rehearse/respond/discard 不得带人改名单、省略或精确 []。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ENTRY,
  BRIEF_CONFIRM,
  READ_CONFIRM,
  ACTORS_CONFIRM,
  CANCEL,
  makeStage,
  singleQuestion,
  labelsOf,
} from './support/entry-scene-r2-harness.mjs';

/* -------------------------------------------------------------------------- */
/* 全新合成夹具（不同于前轮；全部非作品材料）                                    */
/* -------------------------------------------------------------------------- */

const CAST = Object.freeze({ a: '闻舟', b: '沈梧', c: '许棠' });
const AT = '合成晨·三刻';
const PLACE = '北岸渡口';
const OWNER = '作者口述·合成052A';
const CUTOFF = '晨雾未散时·合成052A';
const LOCKED = Object.freeze(['主角只能留在北岸渡口']);
const RESERVED = Object.freeze(['渡口账册留到下一回再交代']);

const A_ACT = '把灯提到石阶边。';
const H_A = '闻舟在北岸渡口守了四年渡灯。';
const H_B = '沈梧在渡口木棚里补着一张旧网。';
const H_C = '许棠立在石阶上望着晨雾。';
const FEEL_A = '闻舟心里记挂着晨雾里的船。';

const MD_PATH = '资料/北岸渡口.md';
const MD_QUOTE = Object.freeze({ a: H_A, b: H_B, c: H_C });
const MD_TEXT = ['# 北岸渡口', '', MD_QUOTE.a, '', MD_QUOTE.b, '', MD_QUOTE.c, ''].join('\n');

const TOP_LEVEL_KEYS = Object.freeze([
  'action', 'projectDir', 'sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
  'locked', 'reserved', 'people', 'reach', 'selected', 'deliveries', 'changes',
].sort());
const ORAL_TOP_LEVEL_KEYS = Object.freeze(TOP_LEVEL_KEYS.filter(key => key !== 'sourcePath'));

function baseLabels() {
  return {
    owner: OWNER,
    cutoff: CUTOFF,
    at: AT,
    place: PLACE,
    protagonist: CAST.a,
    locked: [...LOCKED],
    reserved: [...RESERVED],
  };
}

function oralBriefOf(people) {
  return { ...baseLabels(), people };
}

function mdBrief(people) {
  return { sourcePath: MD_PATH, ...baseLabels(), people };
}

/** 普通注册 schema 的 15 个顶层键；不适用项按空串/空数组占位（后半动作的真实形状）。 */
function fullEnvelope(action, fields = {}) {
  return {
    action,
    projectDir: '',
    sourcePath: '',
    owner: '',
    cutoff: '',
    at: '',
    place: '',
    protagonist: '',
    locked: [],
    reserved: [],
    people: [],
    reach: [],
    selected: [],
    deliveries: [],
    changes: [],
    ...fields,
  };
}

/** 口头全字段信封：14 键，故意不带 sourcePath（sourcePath="" 对 propose 仍是旧契约拒绝）。 */
function oralFullEnvelope(action, fields = {}) {
  const { sourcePath: _sourcePath, ...rest } = fullEnvelope(action, fields);
  return rest;
}

/** 前轮统一的 3 人稀疏口头材料（每人都有一条 history/proposal）。 */
function sparsePeople3() {
  return [
    { name: CAST.a, life: [{ kind: 'history', basis: 'proposal', text: H_A }] },
    { name: CAST.b, life: [{ kind: 'history', basis: 'proposal', text: H_B }] },
    { name: CAST.c, life: [{ kind: 'history', basis: 'proposal', text: H_C }] },
  ];
}

/** Markdown 3 人材料：fixed 引文逐字来自 MD_TEXT；甲另有一条 feeling proposal。 */
function mdPeople3() {
  return [
    {
      name: CAST.a,
      life: [
        { kind: 'history', basis: 'fixed', text: H_A, quote: MD_QUOTE.a },
        { kind: 'feeling', basis: 'proposal', text: FEEL_A },
      ],
    },
    { name: CAST.b, life: [{ kind: 'history', basis: 'fixed', text: H_B, quote: MD_QUOTE.b }] },
    { name: CAST.c, life: [{ kind: 'history', basis: 'fixed', text: H_C, quote: MD_QUOTE.c }] },
  ];
}

function emptyPeople3() {
  return [
    { name: CAST.a, life: [] },
    { name: CAST.b, life: [] },
    { name: CAST.c, life: [] },
  ];
}

/* -------------------------------------------------------------------------- */
/* 自写最小 JSON Schema 校验器（无外部依赖；递归 items）                        */
/* -------------------------------------------------------------------------- */

function jsonTypeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matchesJsonType(value, type) {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'boolean': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'null': return value === null;
    default: return true;
  }
}

/**
 * 覆盖本轮所需关键词：type/properties/required/additionalProperties/items/enum/minItems/
 * maxItems/minLength/maxLength；另支持 const/minimum/maximum/pattern/uniqueItems 与
 * allOf/anyOf/oneOf/not/if-then-else（兼容条件式声明方案）。返回 [{path, message}]。
 */
function validateJsonSchema(value, schema, path = '$', errors = []) {
  if (schema === undefined || schema === true) return errors;
  if (schema === false) {
    errors.push({ path, message: 'schema=false：不接受任何值' });
    return errors;
  }
  if (schema === null || typeof schema !== 'object') return errors;
  const fail = message => errors.push({ path, message });

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some(type => matchesJsonType(value, type))) {
      fail(`type 应为 ${types.join('|')}，实得 ${jsonTypeOf(value)}`);
      return errors;
    }
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) {
    fail(`const 应为 ${JSON.stringify(schema.const)}，实得 ${JSON.stringify(value)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => isDeepStrictEqual(item, value))) {
    fail(`enum 只允许 ${JSON.stringify(schema.enum)}，实得 ${JSON.stringify(value)}`);
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      fail(`minLength 要求至少 ${schema.minLength} 字符，实得 ${value.length}`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      fail(`maxLength 要求至多 ${schema.maxLength} 字符，实得 ${value.length}`);
    }
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) {
      fail(`pattern 不匹配：${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) fail(`minimum 要求 >= ${schema.minimum}，实得 ${value}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) fail(`maximum 要求 <= ${schema.maximum}，实得 ${value}`);
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      fail(`minItems 要求数组至少 ${schema.minItems} 项，实得 ${value.length}`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      fail(`maxItems 要求数组至多 ${schema.maxItems} 项，实得 ${value.length}`);
    }
    if (schema.uniqueItems === true) {
      for (let left = 0; left < value.length; left += 1) {
        for (let right = left + 1; right < value.length; right += 1) {
          if (isDeepStrictEqual(value[left], value[right])) fail(`uniqueItems 存在重复项（${left} 与 ${right}）`);
        }
      }
    }
    if (schema.items !== undefined) {
      if (Array.isArray(schema.items)) {
        for (let index = 0; index < Math.min(value.length, schema.items.length); index += 1) {
          validateJsonSchema(value[index], schema.items[index], `${path}[${index}]`, errors);
        }
        if (schema.additionalItems !== undefined && value.length > schema.items.length) {
          if (schema.additionalItems === false) fail(`additionalItems=false：不允许第 ${schema.items.length + 1} 项起的位置项`);
          else if (schema.additionalItems !== true) {
            for (let index = schema.items.length; index < value.length; index += 1) {
              validateJsonSchema(value[index], schema.additionalItems, `${path}[${index}]`, errors);
            }
          }
        }
      } else {
        for (let index = 0; index < value.length; index += 1) {
          validateJsonSchema(value[index], schema.items, `${path}[${index}]`, errors);
        }
      }
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) errors.push({ path: `${path}.${key}`, message: `required 缺少必需字段 ${key}` });
      }
    }
    if (typeof schema.minProperties === 'number' && Object.keys(value).length < schema.minProperties) {
      fail(`minProperties 要求至少 ${schema.minProperties} 个字段，实得 ${Object.keys(value).length}`);
    }
    if (typeof schema.maxProperties === 'number' && Object.keys(value).length > schema.maxProperties) {
      fail(`maxProperties 要求至多 ${schema.maxProperties} 个字段，实得 ${Object.keys(value).length}`);
    }
    const properties = schema.properties ?? {};
    if (schema.additionalProperties !== undefined) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(properties, key)) continue;
        if (schema.additionalProperties === false) {
          errors.push({ path: `${path}.${key}`, message: `additionalProperties=false：不允许未声明字段 ${key}` });
        } else if (schema.additionalProperties !== true) {
          validateJsonSchema(value[key], schema.additionalProperties, `${path}.${key}`, errors);
        }
      }
    }
    for (const [key, subSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) validateJsonSchema(value[key], subSchema, `${path}.${key}`, errors);
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const subSchema of schema.allOf) validateJsonSchema(value, subSchema, path, errors);
  }
  if (Array.isArray(schema.anyOf)) {
    const branches = schema.anyOf.map(subSchema => validateJsonSchema(value, subSchema, path, []));
    if (!branches.some(branch => branch.length === 0)) {
      fail(`anyOf 任一分支均不满足：${branches.map(branch => branch.map(item => item.message).join(';')).join(' | ')}`);
    }
  }
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf.map(subSchema => validateJsonSchema(value, subSchema, path, []));
    const valid = branches.filter(branch => branch.length === 0).length;
    if (valid !== 1) fail(`oneOf 应恰有 1 个分支满足，实得 ${valid} 个`);
  }
  if (schema.not !== undefined && validateJsonSchema(value, schema.not, path, []).length === 0) {
    fail('not 条件不应被满足');
  }
  if (schema.if !== undefined) {
    const ifValid = validateJsonSchema(value, schema.if, path, []).length === 0;
    if (ifValid && schema.then !== undefined) validateJsonSchema(value, schema.then, path, errors);
    if (!ifValid && schema.else !== undefined) validateJsonSchema(value, schema.else, path, errors);
  }
  return errors;
}

function schemaErrorsOf(schema, value) {
  return validateJsonSchema(value, schema, '$', []);
}

function schemaErrorsText(errors) {
  if (errors.length === 0) return '(无违规)';
  return errors.map(error => `${error.path}: ${error.message}`).join(' | ');
}

/* -------------------------------------------------------------------------- */
/* 普通入口探针与断言工具                                                        */
/* -------------------------------------------------------------------------- */

/** 记录宿主真正 readText 的来源读取次数；不改宿主行为。 */
function instrumentReads(stage) {
  const fsService = stage.host.services.get('fs');
  assert.ok(fsService !== undefined && typeof fsService.readText === 'function', '宿主应提供 fs.readText');
  const original = fsService.readText.bind(fsService);
  const reads = [];
  fsService.readText = async (target, signal) => {
    reads.push(typeof target?.targetKey === 'string' ? target.targetKey : String(target));
    return original(target, signal);
  };
  return reads;
}

async function markdownStage(t) {
  const stage = await makeStage(t);
  await mkdir(join(stage.root, '资料'), { recursive: true });
  await writeFile(join(stage.root, MD_PATH), MD_TEXT, 'utf8');
  return stage;
}

/** 一次性快照：作者提问/授权、派发/回包/解析、读取、队列、书位、写盘与账本位置。 */
async function snapshot(stage, reads) {
  return {
    asks: stage.host.asks.length,
    answers: stage.answers.length,
    answerErrors: stage.answerErrors.length,
    starts: stage.starts.length,
    prompts: stage.prompts.length,
    replies: stage.replies.length,
    resolves: stage.resolveCalls.length,
    reads: reads.length,
    queue: stage.host.answerQueue.length,
    bookRows: stage.bookRows(),
    files: JSON.stringify(await stage.files()),
    ledger: stage.ledger.length,
  };
}

/** 失败单次不得新增提问/授权/派发/回包/解析/读取/书位/写盘；只留本次工具记录（或 raw 零账本）。 */
function assertNoNewEffects(stage, before, after, label, options = {}) {
  const { ignore = [], tool = true } = options;
  for (const key of [
    'asks', 'answers', 'answerErrors', 'starts', 'prompts', 'replies', 'resolves',
    'reads', 'queue', 'bookRows', 'files',
  ]) {
    if (ignore.includes(key)) continue;
    assert.equal(after[key], before[key],
      `${label}：失败单次不得改变 ${key}；before=${String(before[key]).slice(0, 160)} after=${String(after[key]).slice(0, 160)}`);
  }
  const newLedger = stage.ledger.slice(before.ledger);
  if (tool) {
    assert.deepEqual(newLedger.map(entry => entry.kind), ['tool'],
      `${label}：失败单次只应留下本次 writing_entry_scene 调用：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.equal(newLedger[0]?.name, ENTRY, `${label}：留下的工具记录应是 writing_entry_scene`);
  } else {
    assert.equal(after.ledger, before.ledger,
      `${label}：raw 调用不得留下额外工具/授权/派发账本；before=${before.ledger} after=${after.ledger}`);
  }
}

async function attempt(call) {
  try {
    return { threw: false, value: await call() };
  } catch (error) {
    return { threw: true, error };
  }
}

/** 接受两种等价拒绝：参数错误抛出，或安全失败对象（code 在允许集内）。 */
function assertRejected(outcome, label, allowedCodes = ['entry_scene_invalid']) {
  if (outcome.threw) {
    const message = String(outcome.error?.message ?? '');
    assert.ok(outcome.error !== null && typeof outcome.error === 'object', `${label}：应抛出参数错误对象`);
    assert.ok(message.length > 0, `${label}：抛出拒绝应有可读原因`);
    return { thrown: true, code: 'threw', message };
  }
  const value = outcome.value;
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label}：应返回拒绝对象或抛出参数错误，实得 ${JSON.stringify(value)}`);
  assert.equal(value.ok, false, `${label}：必须拒绝，实得 ${JSON.stringify(value).slice(0, 700)}`);
  assert.ok(allowedCodes.includes(value.code),
    `${label}：拒绝码应在 ${allowedCodes.join('/')}，实为 ${String(value.code)}：${JSON.stringify(value).slice(0, 700)}`);
  assert.equal(typeof value.message, 'string', `${label}：拒绝须有 message`);
  assert.ok(value.message.length > 0, `${label}：拒绝 message 不得为空`);
  return { thrown: false, code: value.code, message: value.message, value };
}

function rejectionText(outcome) {
  if (outcome.threw) {
    return `threw ${String(outcome.error?.name ?? 'Error')}: ${String(outcome.error?.message ?? '')}`;
  }
  return `${String(outcome.value?.code ?? '')}: ${String(outcome.value?.message ?? '')}`;
}

async function expectRejectedWithoutEffects(stage, reads, label, call, codes) {
  const before = await snapshot(stage, reads);
  const outcome = await attempt(call);
  const after = await snapshot(stage, reads);
  assertRejected(outcome, label, codes);
  assertNoNewEffects(stage, before, after, label);
  return { outcome, before, after };
}

function rowShape(rows) {
  return rows.map(row => {
    const { ref, ...rest } = row;
    return { ...rest, hasRef: typeof ref === 'string' && ref.length > 0 };
  });
}

function refActors(receipt, rows) {
  const byRef = new Map(rows.map(row => [row.ref, row.actor]));
  return (Array.isArray(receipt.retainable) ? receipt.retainable : [])
    .map(ref => byRef.get(ref) ?? 'unknown-ref')
    .sort();
}

/** 非空 people 的拒绝：ToolArgsError（指向 people）或失败回执；不接受静默成功。 */
function assertPeopleRejected(outcome, label) {
  if (outcome.threw) {
    const error = outcome.error;
    assert.ok(error !== null && typeof error === 'object', `${label}：应抛出参数错误对象`);
    assert.equal(error.name, 'ToolArgsError', `${label}：应为 ToolArgsError，实得 ${String(error.name)}：${String(error.message)}`);
    const message = String(error.message ?? '');
    assert.match(message, /people/u, `${label}：拒绝说明应指向 people：${message}`);
    assert.match(message, /不接受|非空|只属于|不能静默|不得/u, `${label}：拒绝说明应表明不能带人：${message}`);
    return { thrown: true, code: 'ToolArgsError', message };
  }
  const value = outcome.value;
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label}：应抛出 ToolArgsError 或返回拒绝回执，实得 ${JSON.stringify(value)}`);
  assert.equal(value.ok, false, `${label}：非空 people 必须被拒，实得 ${JSON.stringify(value).slice(0, 700)}`);
  assert.ok(['entry_scene_invalid', 'entry_scene_conflict', 'entry_scene_declined'].includes(value.code),
    `${label}：拒绝码应可辨，实为 ${String(value.code)}：${JSON.stringify(value).slice(0, 700)}`);
  const message = String(value.message ?? '');
  assert.match(message, /people/u, `${label}：拒绝说明应指向 people：${message}`);
  return { thrown: false, code: value.code, message };
}

/** 非空错动作字段的拒绝：ToolArgsError（指向字段名）或失败回执。 */
function assertWrongFieldRejected(outcome, label, field) {
  if (outcome.threw) {
    const error = outcome.error;
    assert.ok(error !== null && typeof error === 'object', `${label}：应抛出参数错误对象`);
    assert.equal(error.name, 'ToolArgsError', `${label}：应为 ToolArgsError，实得 ${String(error.name)}：${String(error.message)}`);
    const message = String(error.message ?? '');
    assert.ok(message.includes(field), `${label}：拒绝说明应指向 ${field}：${message}`);
    assert.match(message, /不接受|非空|只属于|不能静默|不得/u, `${label}：拒绝说明应表明不能带该字段：${message}`);
    return { thrown: true, code: 'ToolArgsError', message };
  }
  const value = outcome.value;
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value),
    `${label}：应抛出 ToolArgsError 或返回拒绝回执，实得 ${JSON.stringify(value)}`);
  assert.equal(value.ok, false, `${label}：非空错动作字段必须被拒，实得 ${JSON.stringify(value).slice(0, 700)}`);
  const message = String(value.message ?? '');
  assert.ok(message.includes(field), `${label}：拒绝说明应指向 ${field}：${message}`);
  return { thrown: false, code: value.code, message };
}

/* -------------------------------------------------------------------------- */
/* S0. JSON Schema 校验器自检与真实登记声明形状                                  */
/* -------------------------------------------------------------------------- */

test('052A-S0 JSON Schema 校验器自检 + 普通 apply 真实登记声明形状（15 顶层键、people items 递归）', async t => {
  // 1) 校验器自检：每个用例覆盖 type/properties/required/additionalProperties/items/enum/
  //    minItems/maxItems/minLength/maxLength，以及条件式声明可能用到的 allOf/anyOf/if-then。
  const selfCases = [
    ['基础对象：合规', { name: '合成', tags: ['a'] }, true],
    ['基础对象：缺 required', { name: '合成' }, false, 'required'],
    ['基础对象：additionalProperties=false', { name: '合成', tags: ['a'], extra: 1 }, false, 'additionalProperties'],
    ['基础对象：type 错', { name: 1, tags: ['a'] }, false, 'type'],
    ['基础对象：minLength', { name: '合', tags: ['a'] }, false, 'minLength'],
    ['基础对象：maxLength', { name: '合成合成合成', tags: ['a'] }, false, 'maxLength'],
    ['基础对象：items enum', { name: '合成', tags: ['a', 'c'] }, false, 'enum'],
    ['基础对象：items type', { name: '合成', tags: [1] }, false, 'type'],
    ['基础对象：minItems', { name: '合成', tags: [] }, false, 'minItems'],
    ['基础对象：maxItems', { name: '合成', tags: ['a', 'a', 'b'] }, false, 'maxItems'],
    ['嵌套 items 对象数组：合规', [{ x: [{ y: 'ok' }] }], true],
    ['嵌套 items 对象数组：内层 minItems', [{ x: [] }], false, 'minItems'],
    ['嵌套 items 对象数组：内层 enum', [{ x: [{ y: 'bad' }] }], false, 'enum'],
    ['嵌套 items 对象数组：内层 required', [{ x: [{}] }], false, 'required'],
    ['条件声明：propose 有人合规', { action: 'propose', flag: null, people: ['一'] }, true],
    ['条件声明：rehearse 空 people 合规', { action: 'rehearse', flag: '合成', people: [] }, true],
    ['条件声明：propose 空 people 违规', { action: 'propose', flag: null, people: [] }, false, 'minItems'],
    ['条件声明：rehearse 非空 people 违规', { action: 'rehearse', flag: null, people: ['一'] }, false, 'maxItems'],
    ['联合类型：null 合规', { action: 'rehearse', flag: null, people: [] }, true],
    ['anyOf：字符串分支合规', '合成', true],
    ['anyOf：数组分支合规', ['一'], true],
    ['anyOf：无分支合规', '合', false, 'anyOf'],
    ['anyOf：数组过长', ['一', '二'], false, 'anyOf'],
  ];
  const baseObjectSchema = {
    type: 'object', additionalProperties: false, required: ['name', 'tags'],
    properties: {
      name: { type: 'string', minLength: 2, maxLength: 4 },
      tags: {
        type: 'array', minItems: 1, maxItems: 2,
        items: { type: 'string', enum: ['a', 'b'] },
      },
    },
  };
  const nestedSchema = {
    type: 'array',
    items: {
      type: 'object', required: ['x'],
      properties: {
        x: {
          type: 'array', minItems: 1,
          items: {
            type: 'object', required: ['y'],
            properties: { y: { type: 'string', enum: ['ok'] } },
          },
        },
      },
    },
  };
  const conditionalSchema = {
    type: 'object', required: ['action', 'flag'],
    properties: {
      action: { enum: ['propose', 'rehearse'] },
      flag: { type: ['string', 'null'] },
      people: { type: 'array', maxItems: 8 },
    },
    allOf: [{
      if: { properties: { action: { const: 'propose' } }, required: ['action'] },
      then: { properties: { people: { minItems: 1 } } },
      else: { properties: { people: { maxItems: 0 } } },
    }],
  };
  const anyOfSchema = { anyOf: [{ type: 'string', minLength: 2 }, { type: 'array', maxItems: 1 }] };
  const schemaForCase = name => {
    if (name.startsWith('基础对象')) return baseObjectSchema;
    if (name.startsWith('嵌套')) return nestedSchema;
    if (name.startsWith('条件声明') || name.startsWith('联合类型')) return conditionalSchema;
    return anyOfSchema;
  };

  for (const [name, value, expectOk, keyword] of selfCases) {
    const errors = schemaErrorsOf(schemaForCase(name), value);
    assert.equal(errors.length === 0, expectOk, `校验器自检 ${name} 期望 ${expectOk ? '合规' : '违规'}，实得：${schemaErrorsText(errors)}`);
    if (!expectOk && keyword !== undefined) {
      assert.ok(errors.some(error => error.message.includes(keyword)),
        `校验器自检 ${name} 应报 ${keyword}，实得：${schemaErrorsText(errors)}`);
    }
    t.diagnostic(`[052A-S0] 校验器自检 ${name} → ${expectOk ? '合规' : schemaErrorsText(errors)}`);
  }

  // 2) 真实登记声明：普通 apply 注册出的工具对象（不是手写 schema）。
  const stage = await makeStage(t);
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  assert.equal(tool.name, ENTRY);
  const schema = tool.parameters;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false, '顶层 schema 仍应 additionalProperties:false');
  assert.deepEqual(schema.required, ['action'], '顶层仍只 required action');
  assert.deepEqual(Object.keys(schema.properties).sort(), [...TOP_LEVEL_KEYS], '顶层仍应恰 15 个已声明键');
  assert.deepEqual(schema.properties.action.enum, ['propose', 'rehearse', 'respond', 'discard']);

  const people = schema.properties.people;
  assert.equal(people.type, 'array');
  assert.equal(people.maxItems, 8, 'people 仍应声明上限 8');
  assert.equal(people.items.type, 'object');
  assert.equal(people.items.additionalProperties, false);
  assert.deepEqual([...people.items.required].sort(), ['life', 'name']);
  const life = people.items.properties.life;
  assert.equal(life.type, 'array');
  assert.equal(life.maxItems, 64);
  assert.equal(life.items.type, 'object');
  assert.equal(life.items.additionalProperties, false);
  assert.deepEqual([...life.items.required].sort(), ['basis', 'kind', 'text']);
  assert.deepEqual([...life.items.properties.kind.enum].sort(),
    ['doing', 'feeling', 'history', 'obligation', 'plan', 'saying', 'unknown']);
  assert.deepEqual([...life.items.properties.basis.enum].sort(), ['fixed', 'proposal', 'rumor', 'unknown']);

  // 3) 用真实登记声明做几项基础判定（与 fix 无关，固定应成立）：
  //    - 稀疏 rehears（只 action）必须始终合规；
  //    - 非法 action/未知顶层键应按声明被校验器抓到；
  //    - 3 人、有人的空 life 的 propose 全字段信封必须合规。
  assert.deepEqual(schemaErrorsOf(schema, { action: 'rehearse' }), [], '稀疏 rehearse（省略 people）应满足登记声明');
  assert.ok(schemaErrorsOf(schema, { action: 'bogus' }).some(error => error.path === '$.action' && error.message.includes('enum')),
    '非法 action 应被登记声明 enum 抓到');
  assert.ok(schemaErrorsOf(schema, { action: 'rehearse', unknownKey: 1 })
    .some(error => error.message.includes('additionalProperties')), '未声明顶层键应被 additionalProperties 抓到');
  const proposeEmptyLife = oralFullEnvelope('propose', oralBriefOf(emptyPeople3()));
  assert.deepEqual(schemaErrorsOf(schema, proposeEmptyLife), [], '3 人空 life 的口头全字段 propose 应满足登记声明');
  assert.equal(Object.keys(proposeEmptyLife).length, 14, '口头全字段信封为 14 键（无 sourcePath）');
});

/* -------------------------------------------------------------------------- */
/* R1. 【红】全字段后续 people=[] 的登记声明合规 + 执行成功 + 全字段/稀疏一致       */
/* -------------------------------------------------------------------------- */

async function runThreeChain(t, mode) {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  const checks = [];
  const invoke = async (label, args) => {
    checks.push({ label, action: args.action, args, errors: schemaErrorsOf(schema, args) });
    return stage.call(ENTRY, args);
  };

  const proposeArgs = mode === 'sparse'
    ? { action: 'propose', ...oralBriefOf(sparsePeople3()) }
    : oralFullEnvelope('propose', oralBriefOf(sparsePeople3()));
  if (mode === 'full') assert.deepEqual(Object.keys(proposeArgs).sort(), [...ORAL_TOP_LEVEL_KEYS], '口头全字段 propose 应为 14 键');

  stage.queueConfirm('entry-scene-brief');
  const proposed = await invoke('propose', proposeArgs);
  assert.equal(proposed.ok, true, `${mode} 的 3 人 propose 应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  const briefQuestion = singleQuestion(stage.host.asks[0]);

  stage.queueConfirm('entry-scene-actors');
  const rehearseArgs = mode === 'sparse'
    ? { action: 'rehearse' }
    : fullEnvelope('rehearse', { projectDir: '.', people: [] });
  if (mode === 'full') assert.equal(Object.keys(rehearseArgs).length, 15, '全字段 rehears 应含顶层 15 键');
  const first = await invoke('rehearse', rehearseArgs);
  assert.equal(first.ok, true, `${mode} 的第一拍应成功：${JSON.stringify(first).slice(0, 700)}`);
  const actorQuestion = singleQuestion(stage.host.asks[1]);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string' && rowA.state === 'candidate',
    `${mode}：第一拍应有闻舟候选 ref`);

  const respondArgs = mode === 'sparse'
    ? { action: 'respond', selected: [rowA.ref], deliveries: [] }
    : fullEnvelope('respond', { projectDir: '.', people: [], selected: [rowA.ref], deliveries: [] });
  if (mode === 'full') assert.equal(Object.keys(respondArgs).length, 15, '全字段 respond 应含顶层 15 键');
  const second = await invoke('respond', respondArgs);
  assert.equal(second.ok, true, `${mode} 的第二拍应成功：${JSON.stringify(second).slice(0, 700)}`);

  const again = await invoke('respond-again', respondArgs);
  assert.equal(again.ok, false, `${mode}：第三拍必须拒绝`);
  assert.equal(again.code, 'entry_scene_conflict', `${mode}：第三拍应为 conflict：${JSON.stringify(again).slice(0, 300)}`);

  const discardArgs = mode === 'sparse'
    ? { action: 'discard' }
    : fullEnvelope('discard', { projectDir: '.', people: [] });
  if (mode === 'full') assert.equal(Object.keys(discardArgs).length, 15, '全字段 discard 应含顶层 15 键');
  const discarded = await invoke('discard', discardArgs);
  assert.equal(discarded.ok, true, `${mode}：discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);

  return {
    stage, reads, checks, proposed, briefQuestion, actorQuestion,
    first, second, again, discarded, rowA,
  };
}

test('052A-R1 初始红｜全字段后续 people=[] 的登记声明应合规且执行成功；全字段与稀疏三人两拍全链语义一致', async t => {
  const sparse = await runThreeChain(t, 'sparse');
  const full = await runThreeChain(t, 'full');

  const violationsOf = chain => chain.checks
    .filter(check => check.errors.length > 0)
    .map(check => ({ label: check.label, action: check.action, errors: check.errors.map(error => `${error.path}: ${error.message}`) }));
  const sparseViolations = violationsOf(sparse);
  const fullViolations = violationsOf(full);

  // 红证据：当前树全字段后续 people=[] 在登记声明上因 minItems 不合规（执行器却成功）。
  t.diagnostic(`[052A-R1] sparse declared-schema violations = ${JSON.stringify(sparseViolations)}`);
  t.diagnostic(`[052A-R1] full declared-schema violations = ${JSON.stringify(fullViolations)}`);
  t.diagnostic(`[052A-R1] full raw rehearse (people=[]) = ${JSON.stringify(full.first)}`);
  t.diagnostic(`[052A-R1] full raw respond (people=[]) = ${JSON.stringify(full.second).slice(0, 600)}`);
  t.diagnostic(`[052A-R1] full raw discard (people=[]) = ${JSON.stringify(full.discarded)}`);

  assert.deepEqual(sparseViolations, [], `稀疏后续路径不应有登记声明违例：${JSON.stringify(sparseViolations)}`);
  assert.deepEqual(fullViolations, [],
    `全字段后续 people=[] 应满足登记声明；实际违例=${JSON.stringify(fullViolations)}；raw rehearse=${JSON.stringify(full.first)}`);

  // 全字段路径在声明合规后必须真的执行成功（不是只看 isError）。
  assert.equal(full.first.ok, true, `全字段 rehearse 应执行成功：${JSON.stringify(full.first).slice(0, 700)}`);
  assert.equal(full.second.ok, true, `全字段 respond 应执行成功：${JSON.stringify(full.second).slice(0, 700)}`);
  assert.equal(full.again.code, 'entry_scene_conflict');
  assert.equal(full.discarded.ok, true);

  // 全字段 vs 稀疏：propose 回执、两问题面、6 次派发 packet/prompt、两拍回执、discard 逐段一致。
  assert.equal(full.proposed.briefId, sparse.proposed.briefId, '全字段与稀疏必须得到同一 briefId');
  assert.deepEqual(full.proposed, sparse.proposed, '全字段与稀疏的 propose 回执应一致');
  assert.deepEqual(full.briefQuestion, sparse.briefQuestion, '全字段与稀疏的提案确认题面/detail 应一致');
  assert.deepEqual(full.actorQuestion, sparse.actorQuestion, '全字段与稀疏的演员确认题面/detail 应一致');

  for (const [label, item] of [['sparse', sparse], ['full', full]]) {
    const { stage } = item;
    assert.equal(stage.starts.length, 6, `${label}：3 人 × 2 拍共 6 次 startActivation`);
    assert.deepEqual(stage.starts.map(call => call.actor),
      [CAST.a, CAST.b, CAST.c, CAST.a, CAST.b, CAST.c], `${label}：派发顺序应始终是已确认的 3 人`);
    assert.equal(stage.host.asks.length, 2, `${label}：口头路径只有提案确认与演员确认两问`);
    assert.deepEqual(stage.answers.map(answer => answer.questionId),
      ['entry-scene-brief', 'entry-scene-actors'], `${label}：两问授权真实记入`);
    assert.equal(stage.bookRows(), 0, `${label}：不得建书位`);
    assert.deepEqual(await stage.files(), {}, `${label}：不得写盘`);
    assert.equal(item.reads.length, 0, `${label}：口头路径不得 readText`);
    assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
      `${label}：只应调用 writing_entry_scene，无降级独写`);
    assert.equal(stage.ledger.some(entry => entry.kind === 'progressCommit'), false, `${label}：不得写进度`);
  }

  for (let index = 0; index < 6; index += 1) {
    assert.deepEqual(full.stage.starts[index].packet, sparse.stage.starts[index].packet,
      `全字段/稀疏第 ${index + 1} 次 startActivation 的 packet 应一致`);
    assert.equal(full.stage.starts[index].prompt, sparse.stage.starts[index].prompt,
      `全字段/稀疏第 ${index + 1} 次 startActivation 的 prompt 应逐字一致`);
  }

  for (const key of ['ok', 'action', 'formalStateWritten', 'briefId', 'peopleCount', 'maxBeats', 'maxCalls', 'dispatched', 'dispatch']) {
    assert.deepEqual(full.first[key], sparse.first[key], `第一拍回执 ${key} 全字段/稀疏应一致`);
    assert.deepEqual(full.second[key], sparse.second[key], `第二拍回执 ${key} 全字段/稀疏应一致`);
  }
  assert.equal(full.first.dispatched, 3);
  assert.equal(full.second.dispatched, 6);
  assert.deepEqual(full.first.dispatch, {
    runtimeEntered: 3, hostStartAttempts: 3, hostStarted: 3, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(full.second.dispatch, {
    runtimeEntered: 6, hostStartAttempts: 6, hostStarted: 6, hostStartUnknown: 0,
    hostSend: 'unknown', billed: 'unknown',
  });
  assert.deepEqual(rowShape(full.first.rows), rowShape(sparse.first.rows), '第一拍 rows 全字段/稀疏应一致（除随机 ref 外）');
  assert.deepEqual(rowShape(full.second.rows), rowShape(sparse.second.rows), '第二拍 rows 全字段/稀疏应一致（除随机 ref 外）');
  assert.deepEqual(full.first.retainable, [], '第一拍后还没有可保留 ref');
  assert.equal(full.second.retainable.includes(full.rowA.ref), true, '明选的第一拍外显应进入 retainable');
  assert.deepEqual(refActors(full.second, full.first.rows), [CAST.a], 'retainable 应只指向明选外显的演员');
  assert.deepEqual(refActors(full.second, full.first.rows), refActors(sparse.second, sparse.first.rows),
    '第二拍 retainable 指向的演员全字段/稀疏应一致');
  assert.deepEqual(full.again, sparse.again, '第三拍 conflict 回执全字段/稀疏应一致');
  assert.deepEqual(full.discarded, sparse.discarded, 'discard 回执全字段/稀疏应一致');

  // 逐人材料：3 人各拿自己的 history；不因全字段 people=[] 而改名单/并包。
  const actorLifeA = full.stage.starts[0].packet.entryLife;
  assert.deepEqual(actorLifeA.history, [{ text: H_A, basis: 'proposal' }]);
  assert.deepEqual(actorLifeA.feelings, []);
  assert.deepEqual(full.stage.starts[1].packet.entryLife.history, [{ text: H_B, basis: 'proposal' }]);
  assert.deepEqual(full.stage.starts[2].packet.entryLife.history, [{ text: H_C, basis: 'proposal' }]);
  assert.equal(full.stage.starts[0].prompt.includes(H_B), false, '他人的 history 不得进入闻舟的 prompt');
  assert.equal(full.stage.starts[1].prompt.includes(H_A), false, '他人的 history 不得进入沈梧的 prompt');
  assert.equal(full.stage.starts[2].prompt.includes(H_A), false, '他人的 history 不得进入许棠的 prompt');
});

/* -------------------------------------------------------------------------- */
/* R2. 【红】全字段后续 people=[] 路径拒绝演员费用                               */
/* -------------------------------------------------------------------------- */

test('052A-R2 初始红｜全字段后续 people=[] 路径拒演员费用：登记声明合规、entry_scene_declined、0 派发 0 写盘', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  stage.actorReply = async () => { throw new Error('未获演员确认不得派发'); };

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.call(ENTRY, oralFullEnvelope('propose', oralBriefOf(sparsePeople3())));
  assert.equal(proposed.ok, true, `夹具 3 人提案应成功：${JSON.stringify(proposed).slice(0, 600)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief']);

  const rehearsArgs = fullEnvelope('rehearse', { projectDir: '.', people: [] });
  assert.equal(Object.keys(rehearsArgs).length, 15, '全字段 rehears 应含顶层 15 键');
  const declaredErrors = schemaErrorsOf(schema, rehearsArgs);

  stage.queueCancel('entry-scene-actors');
  const before = await snapshot(stage, reads);
  const declined = await stage.call(ENTRY, rehearsArgs);
  const after = await snapshot(stage, reads);

  t.diagnostic(`[052A-R2] declared-schema errors = ${JSON.stringify(declaredErrors.map(error => `${error.path}: ${error.message}`))}`);
  t.diagnostic(`[052A-R2] raw declined rehears = ${JSON.stringify(declined)}`);

  assert.deepEqual(declaredErrors, [],
    `全字段后续 people=[] 必须满足登记声明；实际=${schemaErrorsText(declaredErrors)}；raw=${JSON.stringify(declined)}`);
  assert.equal(declined.ok, false, `拒演员确认不得派发：${JSON.stringify(declined).slice(0, 600)}`);
  assert.equal(declined.code, 'entry_scene_declined', JSON.stringify(declined).slice(0, 500));
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.starts.length, 0, '拒演员确认后零 startActivation');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '拒绝后不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '不得写盘');
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-brief', selected: BRIEF_CONFIRM },
    { questionId: 'entry-scene-actors', selected: CANCEL },
  ], '必须有真实提案确认与演员取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'tool'],
      `拒演员费用只应留下本次工具与演员取消应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒演员费用不得派发/付费/写进度');
  }
  assert.equal(after.asks, before.asks + 1);
  assert.equal(after.starts, before.starts);

  // 拒答不消耗第一拍：手动重确认后，全字段 people=[] 路径仍能正常派发已确认的 3 人。
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });
  const retryErrors = schemaErrorsOf(schema, rehearsArgs);
  stage.queueConfirm('entry-scene-actors');
  const retried = await stage.call(ENTRY, rehearsArgs);
  assert.deepEqual(retryErrors, [], `重确认路径也应满足登记声明：${schemaErrorsText(retryErrors)}`);
  assert.equal(retried.ok, true, `手动重确认后应可派发：${JSON.stringify(retried).slice(0, 700)}`);
  assert.equal(stage.starts.length, 3, '应只派发已确认的 3 人');
  assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b, CAST.c]);
  assert.equal(stage.host.asks.length, 3, '仅新增一次演员确认，无自动重复');

  const discarded = await stage.call(ENTRY, fullEnvelope('discard', { projectDir: '.', people: [] }));
  assert.equal(discarded.ok, true);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* N1. 非空 people 在 rehearse / respond / discard 全拒且零副作用                 */
/* -------------------------------------------------------------------------- */

/** 三份原异常 people + 同名/错人/局外人/多人/非数组/非对象/缺字段/额外键等变体。 */
function peopleVariants() {
  return [
    ['原异常①：原名单第一人 life:[]', [{ name: CAST.a, life: [] }]],
    ['原异常②：空名 life:[]', [{ name: '', life: [] }]],
    ['原异常③：原名单第一人带非空 life 的单项', [{
      name: CAST.a,
      life: [{ kind: 'history', basis: 'proposal', text: '合成补记：闻舟又记下一笔。' }],
    }]],
    ['同名重复', [{ name: CAST.a, life: [] }, { name: CAST.a, life: [] }]],
    ['错人：名单内他人（仅带名）', [{ name: CAST.b, life: [] }]],
    ['局外人', [{ name: '过路船夫', life: [] }]],
    ['两人非空（名单子集）', [{ name: CAST.a, life: [] }, { name: CAST.b, life: [] }]],
    ['完整原名单但非空', sparsePeople3()],
    ['按原名单重排且带材料', [
      { name: CAST.c, life: [{ kind: 'history', basis: 'proposal', text: '合成改写：许棠另有经历。' }] },
      { name: CAST.a, life: [] },
    ]],
    ['非数组：字符串', '闻舟'],
    ['非数组：对象', { name: CAST.a, life: [] }],
    ['非数组：null', null],
    ['非数组：数字', 1],
    ['数组元素非对象', ['闻舟']],
    ['缺 life', [{ name: CAST.a }]],
    ['缺 name', [{ life: [] }]],
    ['带未声明键', [{ name: CAST.a, life: [], mood: '合成' }]],
  ];
}

async function expectPeopleRejected(stage, reads, schema, label, action, baseArgs, peopleValue) {
  stage.host.answer({ selected: [ACTORS_CONFIRM] }); // 若错误实现把 people 当可忽略，会消耗它并派发
  const args = fullEnvelope(action, { ...baseArgs, people: peopleValue });
  const declaredErrors = schemaErrorsOf(schema, args); // 记录声明层结果；拒绝由真实执行器兜底
  const before = await snapshot(stage, reads);
  const outcome = await attempt(() => stage.call(ENTRY, args));
  const after = await snapshot(stage, reads);
  const rejection = assertPeopleRejected(outcome, label);
  assertNoNewEffects(stage, before, after, label);
  stage.host.answerQueue.length = 0;
  return { rejection, declaredErrors };
}

test('052A-N1 非空 people｜rehearse/respond/discard 对三份原异常与全部变体全拒，0 读取/提问/派发/写盘、状态保持且不改名单', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.call(ENTRY, { action: 'propose', ...oralBriefOf(sparsePeople3()) });
  assert.equal(proposed.ok, true, `夹具 3 人提案应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief']);
  assert.equal(stage.starts.length, 0);

  const variants = peopleVariants();

  // 1) rehearse：proposed 状态；任何非空 people 都不得改名单。
  for (const [label, value] of variants) {
    const rejected = await expectPeopleRejected(stage, reads, schema, `rehearse 非空 people（${label}）`, 'rehearse', {}, value);
    t.diagnostic(`[052A-N1] rehearse people（${label}）→ ${rejected.rejection.thrown ? 'threw ToolArgsError' : rejected.rejection.code}: ${rejected.rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.host.asks.length, 1, '所有非空 people 的 rehears 都不得新增/消耗作者提问');
  assert.equal(stage.answers.length, 1, '只应保留提案确认这一条既有授权，非空 people 不得消耗任何演员授权');
  assert.equal(stage.answers[0].questionId, 'entry-scene-brief');
  assert.equal(stage.starts.length, 0, '不得派发演员');
  assert.equal(reads.length, 0, '口头路径不得 readText');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '不得写盘');

  // 状态保持：清掉探测队列后，正常稀疏 rehearse（省略 people）仍可执行；只派已确认 3 人。
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(first.ok, true, `非空 people 被拒后原场仍应可用：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(first.peopleCount, 3);
  assert.equal(first.dispatched, 3);
  assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b, CAST.c], '派发名单仍是已确认 3 人');
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.answers.length, 2);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string' && rowA.state === 'candidate');

  // 2) respond：rehearsed 状态；任何非空 people 都不得改名单或派第二拍。
  for (const [label, value] of variants) {
    const rejected = await expectPeopleRejected(stage, reads, schema, `respond 非空 people（${label}）`, 'respond',
      { selected: [rowA.ref], deliveries: [] }, value);
    t.diagnostic(`[052A-N1] respond people（${label}）→ ${rejected.rejection.thrown ? 'threw ToolArgsError' : rejected.rejection.code}: ${rejected.rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.starts.length, 3, '非空 people 的 respond 不得派第二拍');
  assert.equal(stage.host.asks.length, 2, '所有非空 people 的 respond 都不得新增提问');
  assert.equal(stage.answers.length, 2, '不得消耗或追加授权');
  assert.deepEqual(await stage.files(), {}, '不得写盘');

  // 状态保持：正常稀疏 respond（省略 people）仍可进入第二拍，仍是已确认 3 人。
  const second = await stage.call(ENTRY, { action: 'respond', selected: [rowA.ref], deliveries: [] });
  assert.equal(second.ok, true, `非空 people 被拒后第二拍仍应可用：${JSON.stringify(second).slice(0, 700)}`);
  assert.equal(stage.starts.length, 6);
  assert.deepEqual(stage.starts.map(call => call.actor),
    [CAST.a, CAST.b, CAST.c, CAST.a, CAST.b, CAST.c], '两拍派发名单均应是已确认 3 人');
  assert.equal(second.dispatched, 6);

  // 3) discard：responded 状态；任何非空 people 都不得清场/改名单。
  for (const [label, value] of variants) {
    const rejected = await expectPeopleRejected(stage, reads, schema, `discard 非空 people（${label}）`, 'discard', {}, value);
    t.diagnostic(`[052A-N1] discard people（${label}）→ ${rejected.rejection.thrown ? 'threw ToolArgsError' : rejected.rejection.code}: ${rejected.rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.starts.length, 6, '非空 people 的 discard 不得改变派发事实');
  assert.equal(stage.host.asks.length, 2, '所有非空 people 的 discard 都不得新增提问');
  assert.equal(stage.answers.length, 2, '不得消耗或追加授权');
  assert.deepEqual(await stage.files(), {}, '不得写盘');

  // 状态保持：正常稀疏 discard（省略 people）仍能清场，之后旧场不再可 rehearse。
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true, `非空 people 被拒后正常 discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);
  const stale = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(stale.ok, false, 'discard 后不得还能 rehearse');
  assert.equal(stale.code, 'entry_scene_stale', JSON.stringify(stale).slice(0, 300));
  assert.equal(stage.starts.length, 6);

  assert.equal(reads.length, 0, '全流程口头路径不得 readText');
  assert.equal(stage.bookRows(), 0, '全流程不得建书位');
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* N2. 其他错动作非空字段在 rehearse / respond / discard 仍拒                     */
/* -------------------------------------------------------------------------- */

const WRONG_FIELD_VALUES = Object.freeze({
  sourcePath: '资料/错动作来源.md',
  owner: '错动作作者',
  cutoff: '错动作截止',
  at: '错动作时点',
  place: '错动作地点',
  protagonist: CAST.a,
  locked: ['错动作锁定项'],
  reserved: ['错动作保留项'],
  reach: [{ from: CAST.a, to: CAST.b, sight: true, hearing: 'clear' }],
  selected: ['entry-beat-不存在'],
  deliveries: [{ ref: 'entry-beat-不存在', to: CAST.b, channel: 'heard', fragment: '合成片段' }],
  changes: [{ ref: 'entry-beat-不存在', actor: CAST.a, location: '渡口石阶' }],
});

async function expectWrongFieldRejected(stage, reads, schema, label, action, baseArgs, field) {
  stage.host.answer({ selected: [ACTORS_CONFIRM] }); // 若被误吞会消耗它/派发，测试立即可见
  const args = fullEnvelope(action, { ...baseArgs, [field]: WRONG_FIELD_VALUES[field] });
  const declaredErrors = schemaErrorsOf(schema, args); // 先看登记声明；错动作非空字段最终由执行器原边界拒绝
  void declaredErrors;
  const before = await snapshot(stage, reads);
  const outcome = await attempt(() => stage.call(ENTRY, args));
  const after = await snapshot(stage, reads);
  const rejection = assertWrongFieldRejected(outcome, label, field);
  assertNoNewEffects(stage, before, after, label);
  stage.host.answerQueue.length = 0;
  return rejection;
}

test('052A-N2 错动作数据｜rehearse/respond/discard 的非空错动作字段仍拒，零副作用且不耗授权，随后正常继续', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.call(ENTRY, { action: 'propose', ...oralBriefOf(sparsePeople3()) });
  assert.equal(proposed.ok, true, `夹具 3 人提案应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief']);

  // 1) rehearse 拒绝所有非它允许的非空字段。
  const rehearseFields = ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
    'locked', 'reserved', 'reach', 'selected', 'deliveries', 'changes'];
  for (const field of rehearseFields) {
    const rejection = await expectWrongFieldRejected(stage, reads, schema, `rehearse 非空 ${field}`, 'rehearse', {}, field);
    t.diagnostic(`[052A-N2] rehearse 非空 ${field} → ${rejection.thrown ? 'threw ToolArgsError' : rejection.code}: ${rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.host.asks.length, 1, '错动作 rehearse 不得新增/消耗作者提问');
  assert.equal(stage.answers.length, 1, '只应保留提案确认这一条既有授权，错动作 rehearse 不得消耗演员授权');
  assert.equal(stage.answers[0].questionId, 'entry-scene-brief');
  assert.equal(stage.starts.length, 0, '错动作 rehearse 不得派发');
  assert.equal(reads.length, 0);
  assert.deepEqual(await stage.files(), {}, '错动作 rehearse 不得写盘');

  // 状态保持：正常稀疏 rehearse 仍可派发已确认 3 人。
  stage.queueConfirm('entry-scene-actors');
  const first = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(first.ok, true, `错动作被拒后第一拍仍应可用：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(stage.starts.length, 3);
  assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b, CAST.c]);
  const rowA = first.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string');

  // 2) respond 拒绝一切非它允许的非空字段（selected/deliveries/changes 属 respond，不在此列）。
  const respondFields = ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist', 'locked', 'reserved', 'reach'];
  for (const field of respondFields) {
    const rejection = await expectWrongFieldRejected(stage, reads, schema, `respond 非空 ${field}`, 'respond',
      { selected: [rowA.ref], deliveries: [] }, field);
    t.diagnostic(`[052A-N2] respond 非空 ${field} → ${rejection.thrown ? 'threw ToolArgsError' : rejection.code}: ${rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.starts.length, 3, '错动作 respond 不得派第二拍');
  assert.equal(stage.host.asks.length, 2, '错动作 respond 不得新增提问');
  assert.equal(stage.answers.length, 2);
  assert.deepEqual(await stage.files(), {}, '错动作 respond 不得写盘');

  // 状态保持：正常稀疏 respond 仍可进入第二拍。
  const second = await stage.call(ENTRY, { action: 'respond', selected: [rowA.ref], deliveries: [] });
  assert.equal(second.ok, true, `错动作被拒后第二拍仍应可用：${JSON.stringify(second).slice(0, 700)}`);
  assert.equal(stage.starts.length, 6);

  // 3) discard 拒绝一切非它允许的非空字段。
  const discardFields = ['sourcePath', 'owner', 'cutoff', 'at', 'place', 'protagonist',
    'locked', 'reserved', 'reach', 'selected', 'deliveries', 'changes'];
  for (const field of discardFields) {
    const rejection = await expectWrongFieldRejected(stage, reads, schema, `discard 非空 ${field}`, 'discard', {}, field);
    t.diagnostic(`[052A-N2] discard 非空 ${field} → ${rejection.thrown ? 'threw ToolArgsError' : rejection.code}: ${rejection.message.slice(0, 120)}`);
  }
  assert.equal(stage.starts.length, 6, '错动作 discard 不得改变派发事实');
  assert.equal(stage.host.asks.length, 2, '错动作 discard 不得新增提问');
  assert.equal(stage.answers.length, 2);
  assert.deepEqual(await stage.files(), {}, '错动作 discard 不得写盘');

  // 状态保持：正常稀疏 discard 仍能清场，之后旧场不再可 rehearse。
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true, `错动作被拒后正常 discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);
  const stale = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(stale.ok, false, 'discard 后不得还能 rehearse');
  assert.equal(stale.code, 'entry_scene_stale');
  assert.equal(stage.starts.length, 6);

  assert.equal(reads.length, 0, '全流程口头路径不得 readText');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* P1. propose 边界：0/9/重名/空名/主角不在 people；1–8 与空 life 合法            */
/* -------------------------------------------------------------------------- */

test('052A-P1 propose 边界｜0/9/重名/空名/主角不在 people 仍拒；1–8 与空 life 合法，3 人空 life 只派确认的 3 人', async t => {
  // 1) 拒绝边界：全部发生在提问/读取/派发/写盘之前。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    const schema = stage.host.registered.get(ENTRY).parameters;

    const nine = [{ name: CAST.a, life: [] }, ...Array.from({ length: 8 }, (_, index) => ({
      name: `同行者${index + 1}`, life: [],
    }))];
    const bads = [
      ['0 人', [], 'entry_scene_invalid'],
      ['9 人', nine, 'entry_scene_invalid'],
      ['重名', [{ name: CAST.a, life: [] }, { name: CAST.a, life: [] }], 'entry_scene_conflict'],
      ['空名', [{ name: '', life: [] }, { name: CAST.b, life: [] }], 'entry_scene_invalid'],
      ['纯空白名', [{ name: '   ', life: [] }, { name: CAST.b, life: [] }], 'entry_scene_invalid'],
      ['主角不在 people', [{ name: CAST.a, life: [] }, { name: CAST.b, life: [] }], 'entry_scene_invalid', { protagonist: '局外人' }],
    ];
    for (const [name, people, expectedCode, extra = {}] of bads) {
      const args = { action: 'propose', ...oralBriefOf(people), ...extra };
      // 记录登记声明判定（仅作证据；propose 的 0 人/9 人可能由声明或执行器任一兜底）。
      const declared = schemaErrorsOf(schema, args);
      stage.host.answer({ selected: [BRIEF_CONFIRM] });
      const rejected = await expectRejectedWithoutEffects(stage, reads, `052A-P1：${name}`,
        () => stage.call(ENTRY, args), [expectedCode]);
      t.diagnostic(`[052A-P1] ${name} → ${rejectionText(rejected.outcome)}；declared=${declared.length === 0 ? '合规' : schemaErrorsText(declared)}`);
      stage.host.answerQueue.length = 0;
    }
    assert.equal(stage.host.asks.length, 0, '所有非法 propose 不得先问作者');
    assert.equal(stage.answers.length, 0, '不得消耗或记录任何授权');
    assert.equal(reads.length, 0, '非法 propose 不得 readText');
    assert.equal(stage.starts.length, 0, '非法 propose 不得派发');
    assert.equal(stage.bookRows(), 0);
    assert.deepEqual(await stage.files(), {}, '非法 propose 不得写盘');
    assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true);
  }

  // 2) 1 人与 8 人、有人的空 life：普通口头提案可到提案确认并可 discard。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    const schema = stage.host.registered.get(ENTRY).parameters;

    const one = [{ name: CAST.a, life: [] }];
    const eight = [{ name: CAST.a, life: [] }, ...Array.from({ length: 7 }, (_, index) => ({
      name: `同行者${index + 1}`, life: [],
    }))];
    for (const [name, people] of [['1 人', one], ['8 人', eight]]) {
      const args = { action: 'propose', ...oralBriefOf(people) };
      const declared = schemaErrorsOf(schema, args);
      assert.deepEqual(declared, [], `${name}空 life 的 propose 应满足登记声明：${schemaErrorsText(declared)}`);
      stage.queueConfirm('entry-scene-brief');
      const proposed = await stage.call(ENTRY, args);
      assert.equal(proposed.ok, true, `${name}空 life 提案应成功到确认：${JSON.stringify(proposed).slice(0, 700)}`);
      assert.equal(proposed.peopleCount, people.length);
      assert.deepEqual(proposed.cast.map(item => item.name), people.map(person => person.name));
      const discarded = await stage.call(ENTRY, { action: 'discard' });
      assert.equal(discarded.ok, true, `${name}空 life 提案确认后应可 discard`);
    }
    assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-brief'], '两次提案各只问一次提案确认');
    assert.equal(stage.starts.length, 0);
    assert.equal(stage.bookRows(), 0);
    assert.deepEqual(await stage.files(), {});
    assert.equal(reads.length, 0);
  }

  // 3) 3 人空 life 的全字段提案：可确认、可过演员费用、只派发确认的 3 人且各拿自己的空 life。
  {
    const stage = await makeStage(t);
    const reads = instrumentReads(stage);
    const schema = stage.host.registered.get(ENTRY).parameters;
    stage.actorReply = async packet => (packet.actor === CAST.a
      ? { outcome: 'act', text: A_ACT }
      : { outcome: 'silent', text: '' });

    const args = oralFullEnvelope('propose', oralBriefOf(emptyPeople3()));
    assert.equal(Object.keys(args).length, 14, '口头全字段 propose 应为 14 键');
    const declared = schemaErrorsOf(schema, args);
    assert.deepEqual(declared, [], `3 人空 life 全字段 propose 应满足登记声明：${schemaErrorsText(declared)}`);

    stage.queueConfirm('entry-scene-brief');
    const proposed = await stage.call(ENTRY, args);
    assert.equal(proposed.ok, true, `3 人空 life 全字段提案应成功：${JSON.stringify(proposed).slice(0, 700)}`);
    assert.equal(proposed.peopleCount, 3);
    assert.deepEqual(proposed.cast, [{ name: CAST.a }, { name: CAST.b }, { name: CAST.c }]);
    assert.deepEqual(proposed.basisCounts, { fixed: 0, proposal: 0, rumor: 0, unknown: 0 });
    assert.deepEqual(stage.asksIds(), ['entry-scene-brief']);

    stage.queueConfirm('entry-scene-actors');
    const first = await stage.call(ENTRY, { action: 'rehearse' });
    assert.equal(first.ok, true, `3 人空 life 提案应可派发：${JSON.stringify(first).slice(0, 700)}`);
    assert.equal(first.peopleCount, 3);
    assert.equal(first.dispatched, 3);
    assert.deepEqual(stage.starts.map(call => call.actor), [CAST.a, CAST.b, CAST.c], '只应按确认的 3 人派发');
    assert.equal(stage.host.asks.length, 2, '应恰为提案确认与演员确认两问');
    for (const call of stage.starts) {
      for (const bucket of ['history', 'feelings', 'plans', 'doing', 'sayings', 'obligations', 'unknowns']) {
        assert.deepEqual(call.packet.entryLife[bucket], [], `空 life 的 ${bucket} 应为空，不得被补造`);
      }
    }

    const discarded = await stage.call(ENTRY, { action: 'discard' });
    assert.equal(discarded.ok, true);
    assert.equal(stage.bookRows(), 0);
    assert.deepEqual(await stage.files(), {});
    assert.equal(reads.length, 0);
    assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true);
  }
});

/* -------------------------------------------------------------------------- */
/* P2. 权限分开：拒读许可 / 拒提案确认 / 稀疏拒演员费用                           */
/* -------------------------------------------------------------------------- */

test('052A-P2a 权限｜拒读许可：0 readText、0 派发、0 写盘；无自动重试，重新授权后普通入口可用', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  const args = fullEnvelope('propose', mdBrief(mdPeople3()));
  assert.equal(Object.keys(args).length, 15, 'Markdown 全字段 propose 应含顶层 15 键');
  const declared = schemaErrorsOf(schema, args);
  assert.deepEqual(declared, [], `Markdown 全字段 propose 应满足登记声明：${schemaErrorsText(declared)}`);

  stage.queueReadCancel();
  const before = await snapshot(stage, reads);
  const proposed = await stage.call(ENTRY, args);
  const after = await snapshot(stage, reads);
  t.diagnostic(`[052A-P2a] raw propose = ${JSON.stringify(proposed)}`);
  assert.equal(proposed.ok, false, `读许可拒答应为失败：${JSON.stringify(proposed).slice(0, 600)}`);
  assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 500));
  assert.deepEqual(stage.asksIds(), ['entry-scene-read'], '只应问读许可一次，不得进入提案确认');
  assert.equal(stage.host.asks.length, 1);
  assert.equal(reads.length, 0, '拒绝读许可后绝不得 readText 来源');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT }, '不得写盘或改动来源 Markdown');
  assert.deepEqual(stage.answers, [{ questionId: 'entry-scene-read', selected: CANCEL }], '必须有真实作者取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'tool'],
      `拒读许可只应留下本次工具与读许可应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒读许可不得派发/付费/写进度');
  }
  assert.equal(after.answers, before.answers + 1);
  assert.equal(after.reads, before.reads);

  // 拒答不留下可 rehearse 的场，也不得自动重试。
  {
    const pre = await snapshot(stage, reads);
    const stale = await stage.call(ENTRY, { action: 'rehearse' });
    const post = await snapshot(stage, reads);
    assert.equal(stale.ok, false, '拒读许可后不得留下可 rehearse 的场');
    assert.equal(stale.code, 'entry_scene_stale', JSON.stringify(stale).slice(0, 300));
    assertNoNewEffects(stage, pre, post, '052A-P2a 拒答后 rehearse', { ignore: ['reads'] });
    assert.equal(stage.starts.length, 0);
    assert.equal(stage.host.asks.length, 1, 'rehearse 不得补问/重试');
  }

  // 重新取得读许可与提案确认后，普通入口仍可用（无自动重试、无降级独写）。
  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const retried = await stage.call(ENTRY, args);
  assert.equal(retried.ok, true, `拒答后重新走普通入口应可用：${JSON.stringify(retried).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-read', 'entry-scene-brief'],
    '仅新增一次读许可与提案确认，无自动重复问');
  assert.equal(reads.length >= 1, true, '新授权后才读取来源');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT });
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true);
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝与重走全程只应调用 writing_entry_scene，无降级独写');
});

test('052A-P2b 权限｜拒提案确认：只到读许可、0 派发、0 写盘；无自动重试，重新确认后普通入口仍可用', async t => {
  const stage = await markdownStage(t);
  const reads = instrumentReads(stage);
  const args = fullEnvelope('propose', mdBrief(mdPeople3()));

  stage.queueReadConfirm();
  stage.queueCancel('entry-scene-brief');
  const before = await snapshot(stage, reads);
  const proposed = await stage.call(ENTRY, args);
  const after = await snapshot(stage, reads);
  t.diagnostic(`[052A-P2b] raw propose = ${JSON.stringify(proposed)}`);
  assert.equal(proposed.ok, false, `提案确认拒答应为失败：${JSON.stringify(proposed).slice(0, 600)}`);
  assert.equal(proposed.code, 'entry_scene_declined', JSON.stringify(proposed).slice(0, 500));
  assert.deepEqual(stage.asksIds(), ['entry-scene-read', 'entry-scene-brief']);
  assert.equal(stage.host.asks.length, 2, '不得进入演员确认');
  assert.equal(reads.length >= 1, true, '同意只读后才读源并核对引文');
  assert.equal(stage.starts.length, 0, '提案确认拒答不得派演员');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT });
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-read', selected: READ_CONFIRM },
    { questionId: 'entry-scene-brief', selected: CANCEL },
  ], '必须有真实读许可与提案取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'authorAnswer', 'tool'],
      `拒提案确认只应留下本次工具与两次作者应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒提案确认不得派发/付费/写进度');
  }
  assert.equal(after.asks, before.asks + 2);

  {
    const pre = await snapshot(stage, reads);
    const stale = await stage.call(ENTRY, { action: 'rehearse' });
    const post = await snapshot(stage, reads);
    assert.equal(stale.ok, false, '拒提案确认后不得留下可 rehearse 的场');
    assert.equal(stale.code, 'entry_scene_stale', JSON.stringify(stale).slice(0, 300));
    assertNoNewEffects(stage, pre, post, '052A-P2b 拒答后 rehearse', { ignore: ['reads'] });
    assert.equal(stage.starts.length, 0);
    assert.equal(stage.host.asks.length, 2, 'rehearse 不得补问/重试');
  }

  stage.queueReadConfirm();
  stage.queueConfirm('entry-scene-brief');
  const retried = await stage.call(ENTRY, args);
  assert.equal(retried.ok, true, `拒答后重新走普通入口应可用：${JSON.stringify(retried).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(),
    ['entry-scene-read', 'entry-scene-brief', 'entry-scene-read', 'entry-scene-brief'],
    '仅新增一次读许可与提案确认，无自动重复问');
  assert.equal(stage.starts.length, 0);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), { [MD_PATH]: MD_TEXT });
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true);
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '拒绝与重走全程只应调用 writing_entry_scene，无降级独写');
});

test('052A-P2c 权限｜稀疏后续拒演员费用：0 startActivation/0 付费/0 写盘；无自动重试，手动重确认后可派发', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  stage.actorReply = async () => { throw new Error('未获演员确认不得派发'); };

  stage.queueConfirm('entry-scene-brief');
  const proposed = await stage.call(ENTRY, { action: 'propose', ...oralBriefOf(sparsePeople3()) });
  assert.equal(proposed.ok, true, `夹具 3 人提案应成功：${JSON.stringify(proposed).slice(0, 700)}`);
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief']);

  stage.queueCancel('entry-scene-actors');
  const before = await snapshot(stage, reads);
  const declined = await stage.call(ENTRY, { action: 'rehearse' });
  const after = await snapshot(stage, reads);
  t.diagnostic(`[052A-P2c] raw declined rehearse = ${JSON.stringify(declined)}`);
  assert.equal(declined.ok, false, `拒演员确认不得派发：${JSON.stringify(declined).slice(0, 600)}`);
  assert.equal(declined.code, 'entry_scene_declined', JSON.stringify(declined).slice(0, 500));
  assert.deepEqual(stage.asksIds(), ['entry-scene-brief', 'entry-scene-actors']);
  assert.equal(stage.starts.length, 0, '拒演员确认后零 startActivation');
  assert.equal(stage.prompts.length, 0);
  assert.equal(stage.replies.length, 0);
  assert.equal(stage.resolveCalls.length, 0, '拒绝后不得解析模型配置（不付费）');
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {}, '不得写盘');
  assert.deepEqual(stage.answers, [
    { questionId: 'entry-scene-brief', selected: BRIEF_CONFIRM },
    { questionId: 'entry-scene-actors', selected: CANCEL },
  ], '必须有真实提案确认与演员取消授权');
  {
    const newLedger = stage.ledger.slice(before.ledger);
    assert.deepEqual(newLedger.map(entry => entry.kind).sort(), ['authorAnswer', 'tool'],
      `拒演员费用只应留下本次工具与演员取消应答：${JSON.stringify(newLedger).slice(0, 500)}`);
    assert.deepEqual(newLedger.filter(entry => entry.kind === 'tool').map(entry => entry.name), [ENTRY]);
    assert.equal(newLedger.some(entry => ['resolveCallConfig', 'startActivation', 'actorReply', 'progressCommit'].includes(entry.kind)),
      false, '拒演员费用不得派发/付费/写进度');
  }
  assert.equal(after.answers, before.answers + 1);

  // 拒答不消耗第一拍：手动重新确认后才可派发一次，且不重复提问。
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });
  stage.queueConfirm('entry-scene-actors');
  const retried = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(retried.ok, true, `手动重确认后应可派发：${JSON.stringify(retried).slice(0, 700)}`);
  assert.equal(stage.starts.length, 3, '重新确认后三人各派发一次');
  assert.equal(stage.host.asks.length, 3, '仅新增一次演员确认，无自动重复');
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true);
  assert.equal(stage.bookRows(), 0);
  assert.deepEqual(await stage.files(), {});
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* F1. 同 callId 重放 / 不同指纹 conflict / 两拍上限 / discard 后旧确认不复活      */
/* -------------------------------------------------------------------------- */

test('052A-F1 后续｜同 callId 重放只问一次/同回执、不同指纹 conflict；两拍上限与 discard 后旧确认不复活', async t => {
  const stage = await makeStage(t);
  const reads = instrumentReads(stage);
  const schema = stage.host.registered.get(ENTRY).parameters;
  stage.actorReply = async packet => (packet.actor === CAST.a
    ? { outcome: 'act', text: A_ACT }
    : { outcome: 'silent', text: '' });

  const args = oralFullEnvelope('propose', oralBriefOf(sparsePeople3()));
  assert.equal(Object.keys(args).length, 14, '口头全字段 propose 应有 14 键（无 sourcePath）');
  assert.deepEqual(schemaErrorsOf(schema, args), [], '口头全字段 propose 应满足登记声明');

  stage.queueConfirm('entry-scene-brief');
  const first = await stage.raw(ENTRY, args, { callId: '052A-F1-PROPOSE' });
  t.diagnostic(`[052A-F1] raw propose = ${JSON.stringify(first)}`);
  assert.equal(first.ok, true, `新组合以外的普通全字段 propose 应成功：${JSON.stringify(first).slice(0, 700)}`);
  assert.equal(stage.host.asks.length, 1, 'propose 只应问提案确认一次');
  assert.equal(stage.answers.length, 1);

  // 同 callId 同参数重放：同一回执，不重复提问/派发/写盘。
  {
    const before = await snapshot(stage, reads);
    const replay = await stage.raw(ENTRY, args, { callId: '052A-F1-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.deepEqual(replay, first, '同 callId 同请求应返回同一回执');
    assertNoNewEffects(stage, before, after, '052A-F1 propose 同 callId 重放', { tool: false });
    assert.equal(stage.host.asks.length, 1, '重放不得重复提问');
  }
  // 同 callId 不同指纹（换 owner）：conflict；原提案仍有效、授权不消耗。
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, { ...args, owner: '作者口述·合成052A·另一版' }, { callId: '052A-F1-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, '同 callId 换请求不得冒充同一请求');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052A-F1 propose 不同指纹 conflict', { tool: false });
  }
  // 同 callId 换动作：同样 conflict，不消耗原提案。
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, { action: 'rehearse' }, { callId: '052A-F1-PROPOSE' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, '同 callId 换动作不得静默通过');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052A-F1 propose 同 callId 换动作 conflict', { tool: false });
  }
  assert.equal(stage.host.asks.length, 1, '重放与冲突不得追加提问');
  assert.equal(stage.answers.length, 1, '重放与冲突不得消耗或追加授权');
  assert.equal(stage.starts.length, 0);

  // 冲突不污染：原会话用新 callId 正常稀疏 rehearse。
  stage.queueConfirm('entry-scene-actors');
  const firstBeat = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(firstBeat.ok, true, `冲突后原提案仍应可 rehearse：${JSON.stringify(firstBeat).slice(0, 700)}`);
  assert.equal(stage.starts.length, 3);
  assert.equal(stage.host.asks.length, 2);
  const rowA = firstBeat.rows.find(row => row.actor === CAST.a);
  assert.ok(rowA !== undefined && typeof rowA.ref === 'string' && rowA.state === 'candidate');

  // respond 的同 callId 重放与不同指纹 conflict，同样不新增派发/提问。
  const respondArgs = { action: 'respond', selected: [rowA.ref], deliveries: [] };
  const second = await stage.raw(ENTRY, respondArgs, { callId: '052A-F1-RESPOND' });
  t.diagnostic(`[052A-F1] raw respond = ${JSON.stringify(second).slice(0, 500)}`);
  assert.equal(second.ok, true, `第二拍应成功：${JSON.stringify(second).slice(0, 700)}`);
  assert.equal(stage.starts.length, 6);
  {
    const before = await snapshot(stage, reads);
    const replay = await stage.raw(ENTRY, respondArgs, { callId: '052A-F1-RESPOND' });
    const after = await snapshot(stage, reads);
    assert.deepEqual(replay, second, 'respond 同 callId 同请求应返回同一回执');
    assertNoNewEffects(stage, before, after, '052A-F1 respond 同 callId 重放', { tool: false });
  }
  {
    const before = await snapshot(stage, reads);
    const conflict = await stage.raw(ENTRY, { ...respondArgs, selected: [] }, { callId: '052A-F1-RESPOND' });
    const after = await snapshot(stage, reads);
    assert.equal(conflict.ok, false, 'respond 同 callId 换请求应为 conflict');
    assert.equal(conflict.code, 'entry_scene_conflict', JSON.stringify(conflict).slice(0, 400));
    assertNoNewEffects(stage, before, after, '052A-F1 respond 不同指纹 conflict', { tool: false });
  }
  assert.equal(stage.starts.length, 6, '重放/冲突不得新增派发');
  assert.equal(stage.host.asks.length, 2, '重放/冲突不得新增提问');

  // 两拍上限：第三拍 conflict（新 callId 也不得再派）。
  const third = await stage.call(ENTRY, { action: 'respond', selected: [rowA.ref], deliveries: [] });
  assert.equal(third.ok, false, '第三拍必须拒绝');
  assert.equal(third.code, 'entry_scene_conflict', JSON.stringify(third).slice(0, 300));
  assert.equal(stage.starts.length, 6, '第三拍不得新增派发');

  // discard 后旧确认不复活：先排一个旧的演员确认，再 discard；随后 rehearse/respond 均 stale，
  // 旧确认既不被消耗也不触发派发/提问；旧 propose 回执也不得复活。
  stage.host.answer({ selected: [ACTORS_CONFIRM] });
  const discarded = await stage.call(ENTRY, { action: 'discard' });
  assert.equal(discarded.ok, true, `discard 应成功：${JSON.stringify(discarded).slice(0, 300)}`);
  assert.equal(stage.host.answerQueue.length, 1, 'discard 本身不得消费旧确认');
  const asksAfterDiscard = stage.host.asks.length;
  const startsAfterDiscard = stage.starts.length;
  const answersAfterDiscard = stage.answers.length;

  const oldReplay = await stage.raw(ENTRY, args, { callId: '052A-F1-PROPOSE' });
  assert.equal(oldReplay.ok, false, 'discard 后旧 propose 回执/状态不得复活');
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(oldReplay.code),
    `discard 后旧 callId 重放应为 stale/conflict：${JSON.stringify(oldReplay).slice(0, 300)}`);
  const staleRehearse = await stage.call(ENTRY, { action: 'rehearse' });
  assert.equal(staleRehearse.ok, false, 'discard 后不得还能 rehearse');
  assert.equal(staleRehearse.code, 'entry_scene_stale', JSON.stringify(staleRehearse).slice(0, 300));
  const staleRespond = await stage.call(ENTRY, { action: 'respond', selected: [rowA.ref], deliveries: [] });
  assert.equal(staleRespond.ok, false, 'discard 后不得还能 respond');
  assert.ok(['entry_scene_stale', 'entry_scene_conflict'].includes(staleRespond.code),
    `discard 后 respond 应为 stale/conflict：${JSON.stringify(staleRespond).slice(0, 300)}`);

  assert.equal(stage.host.answerQueue.length, 1, 'discard 后旧确认答案不得被消耗（不复活）');
  assert.equal(stage.host.asks.length, asksAfterDiscard, 'discard 后不得再追加作者提问');
  assert.equal(stage.starts.length, startsAfterDiscard, 'discard 后不得派发');
  assert.equal(stage.answers.length, answersAfterDiscard, 'discard 后不得新增授权/消费旧确认');
  stage.host.answerQueue.length = 0;

  assert.equal(reads.length, 0, '口头路径不得 readText');
  assert.equal(stage.bookRows(), 0, '不得建书位');
  assert.deepEqual(await stage.files(), {}, '全流程不得写盘');
  assert.equal(stage.ledger.filter(entry => entry.kind === 'tool').every(entry => entry.name === ENTRY), true,
    '全程只应调用 writing_entry_scene，无降级独写');
});

/* -------------------------------------------------------------------------- */
/* D1. 【红】模型可见说明：action / people / 工具 description                     */
/* -------------------------------------------------------------------------- */

test('052A-D1 模型可见说明｜action/people/工具 description 写清 people 只属 propose、后三动作不得带人改名单、省略或精确 []', async t => {
  const stage = await makeStage(t);
  const tool = stage.host.registered.get(ENTRY);
  assert.ok(tool !== undefined, '普通 apply 应注册 writing_entry_scene');
  const schema = tool.parameters;
  const toolDesc = String(tool.description ?? '');
  const actionDesc = String(schema.properties.action?.description ?? '');
  const peopleDesc = String(schema.properties.people?.description ?? '');
  const all = [toolDesc, actionDesc, peopleDesc].join('\n');

  t.diagnostic(`[052A-D1] action.description = ${actionDesc}`);
  t.diagnostic(`[052A-D1] people.description = ${peopleDesc}`);
  t.diagnostic(`[052A-D1] tool.description = ${toolDesc}`);

  assert.ok(toolDesc.length > 0 && actionDesc.length > 0 && peopleDesc.length > 0, '三处说明都不应为空');

  const RANGE = /1\s*[–—\-~至到]\s*8/u;
  const EMPTY = /\[\]|空数组|空列表|精确空|长度为\s*0|minItems\s*[:：]?\s*0|空\s*people|people\s*(?:为|传|取)\s*空/u;
  const OMIT = /省略|缺省|不传|不填|不带|可省|不给|不提供|不写/u;
  const BAN = /不得|不能|不可|不接受|不允许|禁止|拒绝|不要|勿/u;
  const ROSTER = /改名单|更改名单|变更名单|改动名单|更换名单|换名单|改人|换人|人物名单|名单/u;
  const ONLY_PROPOSE = /(只|仅)[^。；;\n]{0,10}propose|propose[^。；;\n]{0,8}(专用|专属|独有|独用)|除\s*propose|非\s*propose|propose\s*以外/iu;
  const LATER_GROUP = /rehearse[\s\S]{0,100}respond[\s\S]{0,100}discard|后三|后三个|后续动作|后续三|其余动作|其他动作|其余三个|其他三个|另外三个|另外三|其余三|其他三|非\s*propose|除\s*propose|propose\s*以外/iu;

  // 组合起来必须覆盖任务要求的全部语义。
  assert.match(all, RANGE, '说明应写明 people 为 propose 的 1–8 人');
  for (const action of ['rehearse', 'respond', 'discard']) {
    assert.ok(all.includes(action), `说明应提及 ${action}`);
  }
  assert.ok(EMPTY.test(all), '说明应写清 people 可精确传 []（空数组）');
  assert.ok(OMIT.test(all), '说明应写清 people 可省略');
  assert.ok(BAN.test(all), '说明应写清不得/不能/不接受之类的禁令');
  assert.ok(ROSTER.test(all), '说明应写清不得改名单/不得借 people 改人物名单');

  // 三处说明各自都应真正触及 people 禁令（不能只靠别处暗示；模型三处都会看到）。
  for (const [label, text] of [['tool.description', toolDesc], ['action.description', actionDesc], ['people.description', peopleDesc]]) {
    assert.ok(text.includes('people'), `${label} 应提及 people`);
    assert.ok(EMPTY.test(text) || OMIT.test(text), `${label} 应说明 people 省略或精确 []：${text.slice(0, 400)}`);
    assert.ok(BAN.test(text) || ONLY_PROPOSE.test(text), `${label} 应写明不得带人/只属于 propose 的限制：${text.slice(0, 400)}`);
    assert.ok(LATER_GROUP.test(text), `${label} 应指向 rehearse/respond/discard（后三动作）：${text.slice(0, 400)}`);
  }

  // people 说明本身应保留 propose 1–8 人与生活材料语义，且明确只属于 propose。
  assert.match(peopleDesc, /propose/iu, 'people.description 应标明用于 propose');
  assert.match(peopleDesc, RANGE, 'people.description 应写明 1–8 人');
  assert.ok(/life|生活|材料|入场前/u.test(peopleDesc), 'people.description 应保留 life/材料语义');
});
