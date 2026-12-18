/**
 * 并行 10 S：落笔习性从请求到下一次主笔输入。
 *
 * 只用合成编号事件；真实技能文件只在本测试模块内按原始 UTF-8 读取并核摘要，
 * 正文不写进本文件，也不输出到日志。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as skillModule from '../scripts/trial-audit-skill.mjs';
import { checkSkillDelivery } from '../scripts/trial-audit-skill.mjs';

const SESSION = 'S10-MAIN';
const TURN = 'T10-WRITE';
const CALL = 'K10-SKILL';
const OTHER = 'X10-OTHER';
const SKILL_NAME = 'writing-author-draft';
const EXPECTED_SKILL_SHA = 'sha256:610f17a5e392370efe5e4ab3c7a22b4067e8960c27dbfe613ad0e2edd1436cb1';

const digest = (value) => `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
const skillBytes = readFileSync(new URL('../skills/writing-author-draft/SKILL.md', import.meta.url));
const skillBody = skillBytes.toString('utf8');
const skillSha = digest(skillBytes);

const request = (extra = {}) => ({ kind: 'request', sessionId: SESSION, callId: CALL, name: SKILL_NAME, ...extra });
const result = (extra = {}) => ({ kind: 'result', sessionId: SESSION, callId: CALL, ok: true, body: skillBody, ...extra });
const compose = (extra = {}) => ({ kind: 'compose', sessionId: SESSION, turnId: TURN, inputs: [], ...extra });
const payload = (events, extra = {}) => ({ sessionId: SESSION, turnId: TURN, skillSha256: skillSha, events, ...extra });
const check = (events, extra = {}) => checkSkillDelivery(payload(events, extra));
const invalid = { ok: false, code: 'invalid' };
const scope = { ok: false, code: 'scope' };
const nullProto = (value) => Object.assign(Object.create(null), value);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

test('模块只导出 checkSkillDelivery 一个函数', () => {
  assert.deepEqual(Object.keys(skillModule), ['checkSkillDelivery']);
  assert.equal(typeof skillModule.checkSkillDelivery, 'function');
  assert.equal(skillModule.checkSkillDelivery, checkSkillDelivery);
});

test('实际技能文件按原始 UTF-8 读取并核摘要', () => {
  assert.equal(skillSha, EXPECTED_SKILL_SHA);
  assert.ok(Buffer.from(skillBody, 'utf8').equals(skillBytes));
  assert.equal(digest(skillBody), skillSha);
});

test('delivered：请求、成功回执与逐字一致的输入块齐全', () => {
  const events = [request(), result(), compose({ inputs: [{ callId: CALL, body: skillBody }] })];
  assert.deepEqual(check(events), { ok: true, state: 'delivered' });
});

test('not_requested：只有一次主笔落笔，没有技能请求', () => {
  assert.deepEqual(check([compose()]), { ok: true, state: 'not_requested' });
});

test('requested：只请求技能名、结果尚未返回不算送达', () => {
  assert.deepEqual(check([request(), compose()]), { ok: true, state: 'requested' });
});

test('late：技能请求发生在落笔之后', () => {
  assert.deepEqual(check([compose(), request()]), { ok: true, state: 'late' });
});

test('late：成功、失败结果或结果与请求都晚于落笔', () => {
  assert.deepEqual(check([request(), compose(), result()]), { ok: true, state: 'late' });
  assert.deepEqual(check([request(), compose(), result({ ok: false, body: '合成错误提示' })]), { ok: true, state: 'late' });
  assert.deepEqual(check([compose(), request(), result()]), { ok: true, state: 'late' });
});

test('failed：落笔前收到失败回执', () => {
  assert.deepEqual(check([request(), result({ ok: false, body: '' }), compose()]), { ok: true, state: 'failed' });
  assert.deepEqual(check([request(), result({ ok: false, body: '合成错误提示' }), compose()]), { ok: true, state: 'failed' });
});

test('different：成功回执正文摘要不符（尾字差异）', () => {
  assert.deepEqual(check([request(), result({ body: `${skillBody}尾` }), compose()]), { ok: true, state: 'different' });
  assert.deepEqual(check([request(), result({ body: skillBody.slice(0, -1) }), compose()]), { ok: true, state: 'different' });
});

test('different：摘要正确但输入块与回执正文不逐字一致', () => {
  assert.deepEqual(check([request(), result(), compose({ inputs: [{ callId: CALL, body: `${skillBody}尾` }] })]), { ok: true, state: 'different' });
  assert.deepEqual(check([request(), result(), compose({ inputs: [{ callId: CALL, body: skillBody.slice(0, -1) }] })]), { ok: true, state: 'different' });
});

test('not_in_prompt：成功且摘要正确，但主笔输入没有该块', () => {
  assert.deepEqual(check([request(), result(), compose()]), { ok: true, state: 'not_in_prompt' });
});

test('只发送技能名不因关键词或技能名文本被当成送达', () => {
  assert.deepEqual(check([request(), result({ body: SKILL_NAME }), compose({ inputs: [{ callId: CALL, body: SKILL_NAME }] })]), { ok: true, state: 'different' });
  assert.deepEqual(check([request(), result({ ok: false, body: SKILL_NAME }), compose()]), { ok: true, state: 'failed' });
});

test('换会话属于 scope', () => {
  assert.deepEqual(check([request({ sessionId: OTHER }), result(), compose()]), scope);
  assert.deepEqual(check([request(), result({ sessionId: OTHER }), compose()]), scope);
  assert.deepEqual(check([request(), result(), compose({ sessionId: OTHER })]), scope);
  assert.deepEqual(check([compose({ sessionId: OTHER })]), scope);
});

test('换轮次属于 scope', () => {
  assert.deepEqual(check([request(), result(), compose({ turnId: OTHER })]), scope);
  assert.deepEqual(check([request(), compose({ turnId: OTHER })]), scope);
  assert.deepEqual(check([compose({ turnId: OTHER })]), scope);
});

test('错 callId 属于 scope', () => {
  assert.deepEqual(check([request(), result({ callId: OTHER }), compose()]), scope);
  assert.deepEqual(check([request({ callId: OTHER }), result(), compose()]), scope);
  assert.deepEqual(check([request(), result(), compose({ inputs: [{ callId: OTHER, body: skillBody }] })]), scope);
});

test('重复、缺失与乱序事件属于 invalid', () => {
  assert.deepEqual(check([request(), request(), compose()]), invalid);
  assert.deepEqual(check([request(), compose(), compose()]), invalid);
  assert.deepEqual(check([request(), result(), result()]), invalid);
  assert.deepEqual(check([request()]), invalid);
  assert.deepEqual(check([request(), result()]), invalid);
  assert.deepEqual(check([result(), request(), compose()]), invalid);
  assert.deepEqual(check([compose(), result(), request()]), invalid);
  assert.deepEqual(check([result(), compose()]), invalid);
  assert.deepEqual(check([compose(), result()]), invalid);
  assert.deepEqual(check([request(), compose(), result(), result()]), invalid);
});

test('无有效回执却自填输入块属于 invalid', () => {
  assert.deepEqual(check([request(), compose({ inputs: [{ callId: CALL, body: skillBody }] })]), invalid);
  assert.deepEqual(check([request(), result({ ok: false, body: '' }), compose({ inputs: [{ callId: CALL, body: skillBody }] })]), invalid);
  assert.deepEqual(check([request(), compose({ inputs: [{ callId: CALL, body: skillBody }] }), result()]), invalid);
  assert.deepEqual(check([compose({ inputs: [{ callId: CALL, body: skillBody }] })]), invalid);
});

test('字段白名单、符号键、不可枚举与访问器均 invalid', () => {
  const extraTop = payload([request(), result(), compose()]);
  extraTop.note = 'x';
  assert.deepEqual(checkSkillDelivery(extraTop), invalid);

  const extraRequest = request();
  extraRequest.note = 'x';
  assert.deepEqual(check([extraRequest, result(), compose()]), invalid);

  const symbolRequest = request();
  symbolRequest[Symbol('note')] = 'x';
  assert.deepEqual(check([symbolRequest, result(), compose()]), invalid);

  const hiddenCompose = compose();
  Object.defineProperty(hiddenCompose, 'note', { value: 'x', enumerable: false });
  assert.deepEqual(check([request(), result(), hiddenCompose]), invalid);

  const accessorRequest = request();
  Object.defineProperty(accessorRequest, 'callId', { enumerable: true, get: () => CALL });
  assert.deepEqual(check([accessorRequest, result(), compose()]), invalid);

  const inheritedRequest = Object.assign(Object.create({ note: 'x' }), request());
  assert.deepEqual(check([inheritedRequest, result(), compose()]), invalid);

  assert.deepEqual(check([request({ name: 'other-skill' }), result(), compose()]), invalid);
  assert.deepEqual(check([request(), result({ ok: 1 }), compose()]), invalid);
  assert.deepEqual(check([request(), result(), compose({ inputs: [{ callId: CALL, body: skillBody, note: 'x' }] })]), invalid);
});

test('ID 与摘要按共用约定校验', () => {
  const longCall = 'K'.repeat(200);
  assert.deepEqual(check([
    request({ callId: longCall }),
    result({ callId: longCall }),
    compose({ inputs: [{ callId: longCall, body: skillBody }] }),
  ]), { ok: true, state: 'delivered' });
  assert.deepEqual(check([request({ callId: 'K'.repeat(201) }), result({ callId: 'K'.repeat(201) }), compose()]), invalid);
  assert.deepEqual(check([request({ callId: '' }), result(), compose()]), invalid);
  assert.deepEqual(check([request({ callId: 'K\u0007' }), result({ callId: 'K\u0007' }), compose()]), invalid);
  assert.deepEqual(check([request({ sessionId: `${SESSION}\u2028` }), result(), compose()]), invalid);
  assert.deepEqual(check([compose()], { sessionId: `${SESSION} ` }), invalid);
  assert.deepEqual(check([compose()], { turnId: `${TURN}\u2029` }), invalid);
  assert.deepEqual(check([compose()], { skillSha256: `sha256:${'A'.repeat(64)}` }), invalid);
  assert.deepEqual(check([compose()], { skillSha256: `${skillSha}\n` }), invalid);
  assert.deepEqual(check([compose()], { skillSha256: `sha256:${'a'.repeat(63)}` }), invalid);
  assert.deepEqual(checkSkillDelivery({ sessionId: SESSION, turnId: TURN, events: [compose()] }), invalid);
});

test('正文长度上限与孤立代理项按共用约定校验', () => {
  assert.deepEqual(check([request(), result({ body: 'a'.repeat(1_000_000) }), compose()]), { ok: true, state: 'different' });
  assert.deepEqual(check([request(), result({ body: 'a'.repeat(1_000_001) }), compose()]), invalid);
  assert.deepEqual(check([request(), result({ body: 'a\uD800' }), compose()]), invalid);
  assert.deepEqual(check([request(), result(), compose({ inputs: [{ callId: CALL, body: 'a\uDC00' }] })]), invalid);
});

test('数组空洞、额外键与数量边界均 invalid', () => {
  const sparseEvents = [request(), result(), compose()];
  delete sparseEvents[1];
  assert.deepEqual(check(sparseEvents), invalid);

  const extraEvents = [request(), result(), compose()];
  extraEvents.note = 'x';
  assert.deepEqual(check(extraEvents), invalid);

  assert.deepEqual(check([request(), 'result', compose()]), invalid);
  assert.deepEqual(check([request(), compose(), 'request']), invalid);
  assert.deepEqual(check([]), invalid);
  assert.deepEqual(check([request(), result(), compose(), request()]), invalid);
  assert.deepEqual(check({ 0: request(), 1: result(), 2: compose(), length: 3 }), invalid);

  const sparseInputs = [];
  sparseInputs.length = 1;
  assert.deepEqual(check([request(), result(), compose({ inputs: sparseInputs })]), invalid);

  const extraInputs = [{ callId: CALL, body: skillBody }];
  extraInputs.note = 'x';
  assert.deepEqual(check([request(), result(), compose({ inputs: extraInputs })]), invalid);

  assert.deepEqual(check([
    request(),
    result(),
    compose({ inputs: [{ callId: CALL, body: skillBody }, { callId: CALL, body: skillBody }] }),
  ]), invalid);
});

test('空原型对象被接受，且重复调用不串状态', () => {
  const make = () => {
    const top = Object.create(null);
    top.sessionId = SESSION;
    top.turnId = TURN;
    top.skillSha256 = skillSha;
    top.events = [
      nullProto(request()),
      nullProto(result()),
      nullProto(compose({ inputs: [nullProto({ callId: CALL, body: skillBody })] })),
    ];
    return top;
  };
  const delivered = make();
  assert.deepEqual(checkSkillDelivery(delivered), { ok: true, state: 'delivered' });
  assert.deepEqual(checkSkillDelivery(delivered), { ok: true, state: 'delivered' });
  const changed = make();
  changed.skillSha256 = digest('');
  assert.deepEqual(checkSkillDelivery(changed), { ok: true, state: 'different' });
  assert.deepEqual(checkSkillDelivery(delivered), { ok: true, state: 'delivered' });
});

test('冻结输入不被修改', () => {
  const input = payload([
    request(),
    result(),
    compose({ inputs: [{ callId: CALL, body: skillBody }] }),
  ]);
  const before = JSON.stringify(input);
  deepFreeze(input);
  assert.deepEqual(checkSkillDelivery(input), { ok: true, state: 'delivered' });
  assert.equal(JSON.stringify(input), before);
});

test('内容字符串允许空串，仍按摘要与逐字一致判定', () => {
  const emptySha = digest('');
  assert.deepEqual(check([
    request(),
    result({ body: '' }),
    compose({ inputs: [{ callId: CALL, body: '' }] }),
  ], { skillSha256: emptySha }), { ok: true, state: 'delivered' });
  assert.deepEqual(check([request(), result({ body: '' }), compose()], { skillSha256: emptySha }), { ok: true, state: 'not_in_prompt' });
  assert.deepEqual(check([request(), result({ body: '' }), compose()], { skillSha256: skillSha }), { ok: true, state: 'different' });
});
