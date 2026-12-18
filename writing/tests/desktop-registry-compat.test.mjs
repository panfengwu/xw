import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

function registry(options, entries, failRestriction = false) {
  const h = createFakeDshHost({ root: '.' });
  const tools = h.ctx.tools;
  if (entries !== 'legacy') {
    delete tools.definitions;
    if (entries !== undefined) {
      tools.getAll = function (...args) {
        assert.equal(this, tools);
        assert.equal(args.length, 0);
        if (entries === 'fail') throw new Error('read failed');
        return entries.map(name => ({ name }));
      };
    }
  }
  if (failRestriction) tools.restrict = () => { throw new Error('no tool scope'); };
  try {
    apply(h.ctx, options);
    assert.ok(h.registered.has('writing_begin'));
    assert.equal(h.restrictions.length, 1);
    return h.restrictions[0];
  } finally {
    for (const dispose of h.disposers.reverse()) dispose();
  }
}
const allowGlobalTools = ['skill', 'propose_action'];
const options = { allowGlobalTools };
const names = ['read', 'skill', 'propose_action', 'team_task_list', 'other'];

test('0.3 普通写作只保留显式允许的已注册工具', () => {
  assert.deepEqual(registry(options, names), { allow: allowGlobalTools });
});
test('0.3 绑定试读只允许继承 skill，不引入正式动作或团队工具', () => {
  assert.deepEqual(registry({ ...options, stageTrialOnly: true, trialDesk: true, trialRevision: true }, names), { allow: ['skill'] });
});
test('0.3 缺项不占位、同名不重复，默认无全局继承', () => {
  assert.deepEqual(registry(options, ['skill', 'skill']), { allow: ['skill'] });
  assert.deepEqual(registry({}, names), { allow: [] });
});
test('0.3 视图缺失或异常不扩大继承面', () => {
  for (const view of [undefined, 'fail', []]) assert.deepEqual(registry(options, view), { allow: [] });
});
test('0.3 限制未能安装时不能报告激活成功', () => {
  assert.throws(() => registry(options, names, true), /no tool scope/u);
});
test('0.2 旧注册表继续走原 deny 清单', () => {
  assert.deepEqual(registry({}, 'legacy'), { deny: ['read', 'write', 'edit', 'bash', 'ask_user_question'] });
});
