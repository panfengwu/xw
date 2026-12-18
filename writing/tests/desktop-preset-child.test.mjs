import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../dist/adapters/desktop/plugin.js';
import { createFakeDshHost } from './support/fake-dsh-host.mjs';

// 0.3：预设是父层。写作工具属于父层，对选中预设的 Agent 来说都是继承项。
function mount(t, stage = false, { failRead = false, failRoot = false } = {}) {
  const h = createFakeDshHost({ root: '.' });
  const { tools } = h.ctx;
  const globals = new Map(['read', 'skill', 'write', 'propose_action', 'writing_adopt', 'writing_project_init'].map(name => [name, { name }]));
  const agents = [{}, {}];
  let root;
  h.services.set('agentPresets', {});
  delete tools.definitions;
  tools.getAll = () => {
    if (failRead) throw new Error('no global view');
    return [...globals.values()];
  };
  const view = {
    get(name, scope) { return (scope && h.registered.get(name)) || globals.get(name); },
    getAll(scope) { return [...new Map([...globals, ...(scope ? h.registered : [])]).values()]; },
  };
  tools.setRoot = registry => {
    if (failRoot) throw new Error('no scoped root');
    root = registry;
    h.disposers.push(registry.include(view));
  };
  t.after(() => { for (const dispose of h.disposers.reverse()) dispose(); });
  for (const name of ['read', 'ask_user_question', 'skill']) h.registered.set(name, { name });
  apply(h.ctx, { stageTrialOnly: stage, openingTrial: true, omitTools: ['writing_adopt'], allowGlobalTools: ['skill', 'propose_action'] });
  assert.ok(root);
  assert.deepEqual(h.restrictions, []);
  const names = agent => root.getAll(agent).map(t => t.name).sort();
  return { h, globals, agents, root, names, view };
}

test('真实预设的两个下级写手都能看见本次注册的定义，声明和派发一致', t => {
  const { h, agents, root, names, globals } = mount(t);
  for (const agent of agents) {
    assert.deepEqual(names(agent), [...h.registered.keys(), 'propose_action'].sort());
    for (const [name, tool] of h.registered) assert.equal(root.get(name, agent), tool);
    assert.ok(root.get('writing_opening_trial', agent));
    assert.equal(root.get('propose_action', agent), globals.get('propose_action'));
    assert.equal(root.get('writing_adopt', agent), undefined);
  }
});

test('同名全局读工具不能顶替本地读工具，后注册项不能按前缀混入', t => {
  const { h, globals, agents: [agent], root, names } = mount(t);
  assert.notEqual(root.get('read', agent), globals.get('read'));
  h.registered.delete('read');
  for (const name of ['late_marker', 'writing_other', 'read', 'write']) {
    globals.set(name, { name });
    assert.equal(root.get(name, agent), undefined);
    assert.ok(!names(agent).includes(name));
  }
});

test('人物试读保留自己的接戏入口，拒绝全局提案、登记和写盘', t => {
  const { agents: [agent], root, names } = mount(t, true);
  assert.ok(root.get('writing_actor_stage', agent));
  for (const name of ['propose_action', 'writing_project_init', 'writing_adopt', 'writing_delete_file', 'write']) {
    assert.equal(root.get(name, agent), undefined);
    assert.ok(!names(agent).includes(name));
  }
});

test('已卸载或替换的写作定义不能靠原名称取得权限', t => {
  const { h, agents: [agent], root, globals } = mount(t);
  const name = 'writing_review';
  globals.set(name, { name });
  h.registered.delete(name);
  assert.equal(root.get(name, agent), undefined);
  h.registered.set(name, { name });
  assert.equal(root.get(name, agent), undefined);
});

test('全局视图读取失败不放开全局工具，也不误杀本地首章入口', t => {
  const { root, agents: [agent] } = mount(t, false, { failRead: true });
  assert.ok(root.get('writing_opening_trial', agent));
  assert.equal(root.get('propose_action', agent), undefined);
});

test('宿主根安装失败不降级到无限制模式，拒绝第二个注册源', t => {
  assert.throws(() => mount(t, false, { failRoot: true }), /no scoped root/u);
  const { root, view } = mount(t);
  assert.throws(() => root.include(view), /一份宿主工具视图/u);
});
