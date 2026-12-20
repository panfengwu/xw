// A 线单元边界：只测 normalizeContinuityStartArgs04 的纯函数语义。
// 不读任务包，不碰书位或存储，不调用模型。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  START_TEMPLATE_KEYS_04,
  normalizeContinuityStartArgs04,
} from '../dist/adapters/desktop/continuity-args-04.js';
import { A1_TEMPLATE_04, a1Template04 } from './support/full04-a-fixture.mjs';

const HINT_FRAGMENT = '{action:"start"}';

test('A04-args-1 完整 11 键空模板才归一为 minimal；显式合法 projectDir 保留；其它动作原样放行', () => {
  assert.deepEqual(
    [...START_TEMPLATE_KEYS_04].sort(),
    Object.keys(A1_TEMPLATE_04).sort(),
    '兼容白名单应恰是已观测 A1 的 11 个键',
  );
  assert.equal(new Set(START_TEMPLATE_KEYS_04).size, 11);

  const input = a1Template04();
  const frozenBefore = JSON.stringify(input);
  const plain = normalizeContinuityStartArgs04(input);
  assert.equal(plain.ok, true);
  assert.equal(plain.template, true);
  assert.deepEqual(plain.args, { action: 'start' });
  assert.equal(JSON.stringify(input), frozenBefore, '纯函数不得改动调用方参数');

  // 键顺序不参与判定；JSON 对象顺序不承载语义。
  const reversed = Object.fromEntries(Object.entries(a1Template04()).reverse());
  const reordered = normalizeContinuityStartArgs04(reversed);
  assert.equal(reordered.ok, true);
  assert.equal(reordered.template, true);
  assert.deepEqual(reordered.args, { action: 'start' });

  // projectDir 为合法非空目录：有义输入，保留目录并规范化为相对路径；不是 minimal 等价。
  for (const [given, normalized] of [
    ['.', '.'],
    ['卷册', '卷册'],
    ['卷册/第一册', '卷册/第一册'],
  ]) {
    const withDir = normalizeContinuityStartArgs04(a1Template04({ projectDir: given }));
    assert.equal(withDir.ok, true, `${given} 应为合法目录`);
    assert.equal(withDir.template, true);
    assert.deepEqual(withDir.args, { action: 'start', projectDir: normalized });
  }

  // 极小请求（含显式目录）原样放行；空 projectDir 单独给出时走旧 optionalString 语义。
  for (const minimal of [{ action: 'start' }, { action: 'start', projectDir: '.' }]) {
    const got = normalizeContinuityStartArgs04(minimal);
    assert.equal(got.ok, true);
    assert.equal(got.template, false);
    assert.deepEqual(got.args, minimal);
  }
  const minimalEmptyDir = normalizeContinuityStartArgs04({ action: 'start', projectDir: '' });
  assert.equal(minimalEmptyDir.ok, true);
  assert.equal(minimalEmptyDir.template, false);
  assert.deepEqual(minimalEmptyDir.args, { action: 'start', projectDir: '' });

  // 其它九动作完全不动：白名单、旧错误与阶段判断仍由原入口负责。
  for (const action of ['freeze', 'read', 'review', 'preview', 'choose', 'from_formal', 'attach', 'rehearse', 'respond']) {
    const args = { action, chapterTitle: '', verdict: 'pass', text: '' };
    const got = normalizeContinuityStartArgs04(args);
    assert.equal(got.ok, true, `${action} 不应被 start 兼容逻辑接管`);
    assert.equal(got.template, false);
    assert.deepEqual(got.args, args);
  }
});

test('A04-args-2 缺任一非 action 键、未知键、非空/错型/空白值一律拒绝且不回显', () => {
  const expectReject = (args, label) => {
    const got = normalizeContinuityStartArgs04(args);
    assert.equal(got.ok, false, `${label}: 应拒绝`);
    assert.equal(typeof got.message, 'string');
    assert.ok(got.message.length > 0, `${label}: 说明不能为空`);
    assert.ok(got.message.includes(HINT_FRAGMENT), `${label}: 应给最小纠正提示`);
    return got;
  };

  // 缺 projectDir 的 10 键、缺其它任一键（action 缺失由旧入口先拒，helper 原样放行）。
  for (const key of Object.keys(A1_TEMPLATE_04)) {
    if (key === 'action') continue;
    expectReject(a1Template04({}, [key]), `缺 ${key}`);
  }
  assert.equal(normalizeContinuityStartArgs04(a1Template04({}, ['action'])).ok, true, '缺 action 的判定归旧入口');

  // 单独 pass / 仅一项带值：部分模板不是占位。
  expectReject({ action: 'start', verdict: 'pass' }, '仅 verdict');
  for (const key of ['chapterTitle', 'draftId', 'summary', 'text']) {
    expectReject(a1Template04({ [key]: 'A04_CANARY_VALUE' }), `仅 ${key} 带值`);
  }
  for (const key of ['deliveries', 'findings', 'retain', 'selected']) {
    expectReject(a1Template04({ [key]: ['A04_CANARY_REF'] }), `仅 ${key} 非空数组`);
  }
  expectReject(a1Template04({ verdict: 'blocked' }), 'verdict=blocked');
  expectReject(a1Template04({ verdict: '' }), 'verdict 空串');

  // 未知键/权限/父版/审批/选稿伪造：一律不能当空模板。
  for (const key of ['confirmed', 'parent', 'permission', 'approved', 'bookId', 'source', 'revision', 'callId', 'turn', 'step', 'selection', 'choice', 'prompt']) {
    expectReject(a1Template04({ [key]: true }), `未知键 ${key}`);
  }
  expectReject({ ...a1Template04({}, ['findings']), findings_: [] }, '改键名');

  // 错型：字符串字段不接受 null/数字/数组/对象；数组字段不接受 null/对象/字符串/数字/类数组。
  for (const key of ['chapterTitle', 'draftId', 'summary', 'text']) {
    for (const bad of [null, 0, [], {}, true]) expectReject(a1Template04({ [key]: bad }), `${key} 错型`);
  }
  for (const bad of [null, '', true, 0, [], {}]) expectReject(a1Template04({ verdict: bad }), 'verdict 错型');
  for (const key of ['deliveries', 'findings', 'retain', 'selected']) {
    for (const bad of [null, {}, 'x', 0, { length: 0 }, [undefined], [null]]) {
      expectReject(a1Template04({ [key]: bad }), `${key} 错型`);
    }
  }
  for (const bad of [null, 0, [], {}, true]) {
    expectReject(a1Template04({ projectDir: bad }), 'projectDir 错型');
  }

  // 空白字符串不是空值；显式合法但非空字段也不能当占位。
  for (const key of ['chapterTitle', 'draftId', 'summary', 'text']) {
    expectReject(a1Template04({ [key]: ' ' }), `${key} 空白`);
  }
  expectReject(a1Template04({ summary: '\n\t ' }), 'summary 控制空白');
  expectReject(a1Template04({ projectDir: ' ' }), 'projectDir 空格');
  expectReject(a1Template04({ projectDir: '\t' }), 'projectDir 制表');

  // 越界/非法相对目录：越权不能因完整模板被放行。
  for (const bad of ['../other', '..', '/abs', 'C:/abs', 'a\\b', 'a//b', './x', 'sub/', 'x/..']) {
    expectReject(a1Template04({ projectDir: bad }), `越界目录 ${bad}`);
  }

  // 错误不回显字段值/路径片段。
  const canaries = ['A04_CANARY_TEXT', 'A04_CANARY_DRAFT', 'A04_CANARY_NOTE', '../A04_CANARY_DIR'];
  for (const [key, value] of [
    ['text', canaries[0]], ['draftId', canaries[1]], ['summary', canaries[2]], ['projectDir', canaries[3]],
  ]) {
    const got = normalizeContinuityStartArgs04(a1Template04({ [key]: value }));
    assert.equal(got.ok, false);
    for (const canary of canaries) {
      assert.equal(got.message.includes(canary), false, `${key} 的拒绝说明不得回显 ${canary}`);
    }
  }
});
