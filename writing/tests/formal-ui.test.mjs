/** 正式卡片浏览器入口离线验收：slot 显示、点击参数、状态文案与隔离预设清单。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { selectFormalSlot as hostSelect, formalStatusLabel as hostLabel, FORMAL_ACTION } from '../dist/adapters/desktop/formal-card.js';

let loadCount = 0;
async function loadClient() {
  const captured = { spec: undefined };
  globalThis.window = { __ModuleLoader__: { load: spec => { captured.spec = spec; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('formal-ui-test', String(++loadCount));
    await import(url);
  } finally {
    delete globalThis.window;
  }
  assert.ok(captured.spec, 'client.js 必须向模块加载器注册工厂');
  const states = [];
  const refs = [];
  const effectDeps = [];
  let hookIndex = 0;
  const react = {
    Fragment: Symbol('Fragment'),
    states,
    beginRender() { hookIndex = 0; },
    createElement(type, props, ...children) { return { type, props: { ...(props ?? {}), children: children.flat(Infinity) } }; },
    useState(initial) {
      const index = hookIndex++;
      if (!(index in states)) states[index] = initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!(index in refs)) refs[index] = { current: initial };
      return refs[index];
    },
    useEffect(callback, deps) {
      const index = hookIndex++;
      const previous = effectDeps[index];
      const changed = deps === undefined || previous === undefined
        || deps.length !== previous.length || deps.some((value, at) => !Object.is(value, previous[at]));
      if (!changed) return undefined;
      effectDeps[index] = deps;
      const cleanup = callback();
      return typeof cleanup === 'function' ? cleanup : undefined;
    },
  };
  const plugin = captured.spec.factory(name => {
    if (name !== 'react') return undefined;
    return react;
  });
  return { spec: captured.spec, plugin, react };
}

const previewWithPlan = {
  previewId: 'preview-1',
  sessionId: 'session-1',
  continuationId: 'cont-1',
  draftId: 'draft-v1',
  reviewId: 'review-1',
  textSha256: 'sha256:x',
  text: '他推开门，门外没有人。',
  projectDir: '',
  plan: {
    chapterTitle: '门外的风',
    predecessorChapterId: 'chapter-1',
    predecessorRevisionId: 'sha256:abc',
    stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }],
  },
};

test('浏览器 slot 选择逻辑与 Host 一致：正文/章名/前章/状态同源', async () => {
  const { plugin } = await loadClient();
  const cases = [
    // 正常待确认
    { cards: { proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId: 'preview-1' } } }, decisions: {} }, previews: { previews: [previewWithPlan] } },
    // 已采用但预览早已丢失
    { cards: { proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId: 'gone' } } }, decisions: { c1: { phase: 'author_adopted' } } }, previews: { previews: [] } },
    // 宿主兜底 dismissed / replaced
    { cards: { proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId: 'gone' } } }, decisions: { c1: { phase: 'dismissed' } } }, previews: { previews: [] } },
    { cards: { proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId: 'gone' } } }, decisions: { c1: { phase: 'replaced' } } }, previews: { previews: [] } },
    // 缺计划
    { cards: { proposals: { c1: { callId: 'c1', action: FORMAL_ACTION, details: { previewId: 'preview-1' } } }, decisions: {} }, previews: { previews: [{ ...previewWithPlan, plan: undefined }] } },
  ];
  for (const sample of cases) {
    const client = plugin.selectFormalSlot(sample.cards, sample.previews).filter(item => item.callId !== undefined);
    const host = hostSelect(sample.cards, sample.previews);
    assert.deepEqual(client, host, JSON.stringify(sample.cards));
  }
});

test('点击只发 sessionId + callId + 动作：不回传正文、章名或采用计划；状态文案正确', async () => {
  const { plugin } = await loadClient();
  const calls = [];
  const remote = { act: (...args) => { calls.push(args); return { status: 'settled', decision: { phase: 'author_adopted' } }; } };
  await remote.act(...plugin.actArgsFor('session-1', 'call-1'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 4);
  assert.equal(calls[0][0], 'session-1');
  assert.equal(calls[0][1], 'call-1');
  assert.equal(calls[0][2], 'verify_adopt');
  assert.equal(calls[0][3], undefined);
  assert.ok(!JSON.stringify(calls[0]).includes('门外的风'));

  const lines = plugin.describeFormalItem({
    chapterTitle: '门外的风',
    predecessorChapterId: 'chapter-1',
    predecessorRevisionId: 'sha256:abc',
    stateChanges: [{ key: '门', value: '已打开', basisQuote: '他推开门' }],
  }).join('\n');
  assert.ok(lines.includes('章名：门外的风'));
  assert.ok(lines.includes('承接前章：chapter-1'));
  assert.ok(lines.includes('故事状态：门 → 已打开'));
  assert.ok(lines.includes('依据：他推开门'));

  const knowledgeLines = plugin.describeFormalItem({
    chapterTitle: '半句',
    predecessorChapterId: 'chapter-1',
    predecessorRevisionId: 'sha256:abc',
    stateChanges: [],
    knowledgeChanges: [{
      holder: '丙',
      content: '甲说“这件事我替他担着”',
      acquisition: 'heard',
      belief: 'unknown',
      memory: 'unknown',
      basisQuote: '丙只听见甲说：“这件事我替他担着。”',
    }],
  }).join('\n');
  assert.ok(knowledgeLines.includes('人物所知：丙'));
  assert.ok(knowledgeLines.includes('亲耳听见'));
  assert.ok(knowledgeLines.includes('依据：丙只听见甲说'));

  const relationshipLines = plugin.describeFormalItem({
    chapterTitle: '信任',
    predecessorChapterId: 'chapter-1',
    predecessorRevisionId: 'sha256:abc',
    stateChanges: [],
    knowledgeChanges: [],
    relationshipChanges: [{
      holder: '乙',
      target: '甲',
      aspect: 'trust',
      change: '开始信任甲',
      cause: '甲替自己担了药钱',
      knownByTarget: 'no',
      basisQuote: '乙知道甲替自己担了药钱后，开始信任甲。',
    }],
  }).join('\n');
  assert.ok(relationshipLines.includes('关系变化：乙 → 甲'));
  assert.ok(relationshipLines.includes('信任'));
  assert.ok(relationshipLines.includes('目标不知道'));

  assert.equal(plugin.formalStatusLabel('adopted'), '已采用');
  assert.equal(plugin.formalStatusLabel('declined'), '未采用');
  assert.equal(plugin.formalStatusLabel('unconfirmed'), '结果待核对');
  assert.equal(plugin.formalStatusLabel('pending'), '待作者确认');
  assert.equal(plugin.formalStatusLabel('adopted'), hostLabel('adopted'));

  // 恢复入口只发 recover_result，不回传正文/计划
  const recoveryArgs = plugin.recoveryArgsFor('session-1', 'call-1');
  assert.equal(recoveryArgs.length, 4);
  assert.equal(recoveryArgs[2], 'recover_result');
  assert.equal(recoveryArgs[3], undefined);
  assert.ok(!JSON.stringify(recoveryArgs).includes('门外的风'));

  // 官方 remote 返回 {ok:true,value:{status}}：界面必须显示「结果待核对」
  const unconfirmed = plugin.normalizeActResult({ ok: true, value: { status: 'unconfirmed', reason: '决定记录失败' } });
  assert.equal(unconfirmed.status, 'unconfirmed');
  const cardsPending = { proposals: { 'call-u': { callId: 'call-u', action: 'writing-formal-adopt', details: { previewId: 'p1' } } }, decisions: {} };
  const previewsPending = { previews: [{ previewId: 'p1', sessionId: 's', continuationId: 'c', draftId: 'd', reviewId: 'r', textSha256: 'x', text: '正文', projectDir: '', plan: { chapterTitle: '章', predecessorChapterId: 'p', predecessorRevisionId: 'r', stateChanges: [] } }] };
  const pendingBefore = plugin.selectFormalSlot(cardsPending, previewsPending, {});
  assert.equal(pendingBefore[0].status, 'pending');
  const afterUnconfirmed = plugin.selectFormalSlot(cardsPending, previewsPending, { 'call-u': { status: unconfirmed.status } });
  assert.equal(afterUnconfirmed[0].status, 'unconfirmed');
  assert.equal(plugin.formalStatusLabel(afterUnconfirmed[0].status), '结果待核对');
  const settled = plugin.normalizeActResult({ ok: true, value: { status: 'settled', decision: { phase: 'author_adopted' } } });
  assert.equal(settled.status, 'settled');
});

test('浏览器入口与隔离预设清单：client 导出、顶层入口、正式预设不含 writing_adopt', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, '@local/dsh-writing');
  assert.equal(manifest.exports['.'], './client-host.js');
  assert.equal(manifest.exports['./core'], './dist/adapters/desktop/plugin.js');
  assert.equal(manifest.exports['./client'], './client.js');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.dsh.client.immediately, true);
  assert.ok(manifest.files.includes('client.js'));
  assert.ok(manifest.files.includes('client-host.js'));
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.ok(patch.includes('id: preset-writing'));
  assert.ok(patch.includes('@local/dsh-writing/core'));
  assert.ok(patch.includes('id: writing-action-cards'));
  assert.ok(patch.includes('id: writing-client-action-cards'));
  assert.ok(patch.includes('id: writing-client-entry'));
  assert.ok(patch.includes('omitTools: [\'writing_adopt\']'));
  assert.ok(patch.includes('formalCard: true'));
  assert.ok(!patch.includes('customSkillDirs'));
  assert.ok(!patch.includes('发布候选'));
  assert.ok(!patch.includes('writing-formal-probe'));
  assert.ok(!patch.includes('formalProbeFailDecisionOnce'));
  const skill = await readFile(new URL('../skills/writing-formal-adopt/SKILL.md', import.meta.url), 'utf8');
  assert.ok(skill.includes('writing-formal-adopt'));
  assert.ok(skill.includes('chapterTitle'));
  assert.ok(skill.includes('stateChanges'));
  const { spec } = await loadClient();
  assert.equal(spec.id, '@local/dsh-writing');
});


test('结果待核对且预览仍在时，当场显示核对入口，只发 recover_result；决定落盘后按钮消失', async () => {
  const { plugin } = await loadClient();
  const cards = { proposals: { c1: { callId: 'c1', action: 'writing-formal-adopt', details: { previewId: 'p1' } } }, decisions: {} };
  const previews = { previews: [{ previewId: 'p1', sessionId: 's', continuationId: 'c', draftId: 'd', reviewId: 'r', textSha256: 'x', text: '冻结正文', projectDir: '', plan: { chapterTitle: '章名', predecessorChapterId: 'ch1', predecessorRevisionId: 'rev1', stateChanges: [] } }] };
  // 未点击：只有采用按钮，没有核对入口
  const before = plugin.selectFormalSlot(cards, previews, {});
  assert.equal(before[0].status, 'pending');
  assert.equal(before[0].canRecover, undefined);
  // Host 返回 unconfirmed：预览还在，也要出现核对入口
  const unconfirmed = plugin.selectFormalSlot(cards, previews, { c1: { status: 'unconfirmed' } });
  assert.equal(unconfirmed[0].status, 'unconfirmed');
  assert.equal(unconfirmed[0].canRecover, true);
  const args = plugin.recoveryArgsFor('session-1', 'c1');
  assert.equal(args[2], 'recover_result');
  assert.equal(args.length, 4);
  assert.equal(args[3], undefined);
  assert.ok(!JSON.stringify(args).includes('章名'));
  // 恢复返回 settled + author_adopted：本地立即视为已采用，不再显示核对/采用按钮
  const settled = plugin.selectFormalSlot(cards, previews, { c1: { status: 'settled', decisionPhase: 'author_adopted' } });
  assert.equal(settled[0].status, 'adopted');
  assert.equal(settled[0].canRecover, undefined);
  // 决定真正落盘：按钮消失
  const adoptedCards = { proposals: cards.proposals, decisions: { c1: { phase: 'author_adopted' } } };
  const after = plugin.selectFormalSlot(adoptedCards, previews, {});
  assert.equal(after[0].status, 'adopted');
  assert.equal(after[0].canRecover, undefined);
});

test('正式发布包不含测试开关，恢复入口文案为「核对结果」', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.name, '@local/dsh-writing');
  // 0.2.41 增加绑定版按人说听只读提取；正式卡 UI 不变。
  assert.equal(manifest.version, '0.2.41');
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(client.includes('核对结果'));
  assert.ok(!client.includes('恢复结果（测试）'));
  assert.ok(!client.includes('测试'));
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.ok(!patch.includes('formalProbe'));
  for (const file of ['plugin.js', 'tools.js', 'formal-card.js']) {
    const src = await readFile(new URL('../dist/adapters/desktop/' + file, import.meta.url), 'utf8');
    assert.ok(!src.includes('formalProbeFailDecisionOnce'), file);
    assert.ok(!src.includes('failDecisionOnce'), file);
  }
});


function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object' && node.props) return textOf(node.props.children);
  return '';
}
function buttonsOf(node, out = []) {
  if (Array.isArray(node)) { for (const child of node) buttonsOf(child, out); return out; }
  if (node !== null && typeof node === 'object' && node.props) {
    if (node.props['data-formal-adopt'] === 'verify' || node.props['data-formal-adopt'] === 'recover') out.push(node);
    buttonsOf(node.props.children, out);
  }
  return out;
}

test('实际 slot 按钮回调：refused/declined/replaced/adopted 都不在投影更新前误报已采用', async () => {
  const scenario = async (hostResult, expectedLabel, forbiddenButtons = 0) => {
    const { plugin, react } = await loadClient();
    const cards = { proposals: { c1: { callId: 'c1', action: 'writing-formal-adopt', details: { previewId: 'p1' } } }, decisions: {} };
    const previews = { previews: [{ previewId: 'p1', sessionId: 's', continuationId: 'c', draftId: 'd', reviewId: 'r', textSha256: 'x', text: '冻结正文', projectDir: '', plan: { chapterTitle: '章名', predecessorChapterId: 'ch1', predecessorRevisionId: 'rev1', stateChanges: [] } }] };
    const calls = [];
    let registered;
    plugin.apply({
      inject: (names, cb) => cb({ remote: { actionCards: { act: async (...args) => { calls.push(args); return hostResult; } } } }),
      slots: { inject: (name, cb) => cb(), register: (spec, component) => { if (spec.id === '@local/dsh-writing:formal-adopt') registered = component; return () => {}; } },
    });
    const props = { sessionId: 'session-1', useProjection: name => name === 'actionCards' ? cards : previews };
    react.beginRender();
    let tree = registered(props);
    const adopt = buttonsOf(tree).find(button => button.props['data-formal-adopt'] === 'verify');
    assert.ok(adopt, '待确认卡应有采用按钮');
    adopt.props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    react.beginRender();
    tree = registered(props);
    const text = textOf(tree);
    assert.ok(text.includes(expectedLabel), '应显示 ' + expectedLabel + '，实际 ' + text);
    assert.ok(!text.includes('已采用') || expectedLabel === '已采用', '非 adopted 不能显示已采用：' + text);
    assert.equal(buttonsOf(tree).length, forbiddenButtons, '投影更新前按钮数量异常');
    return { calls, tree };
  };
  const refused = await scenario({ ok: true, value: { status: 'refused', reason: '会话只读' } }, '已拒绝', 0);
  assert.ok(textOf(refused.tree).includes('会话只读'));
  await scenario({ ok: true, value: { status: 'settled', decision: { phase: 'author_declined' } } }, '未采用', 0);
  await scenario({ ok: true, value: { status: 'settled', decision: { phase: 'replaced' } } }, '已被替换', 0);
  await scenario({ ok: true, value: { status: 'settled', decision: { phase: 'author_adopted' } } }, '已采用', 0);

  // unconfirmed：预览还在也出现「核对结果」，点击只发 recover_result；决定落盘后按钮消失
  const { plugin, react } = await loadClient();
  const cards = { proposals: { c1: { callId: 'c1', action: 'writing-formal-adopt', details: { previewId: 'p1' } } }, decisions: {} };
  const previews = { previews: [{ previewId: 'p1', sessionId: 's', continuationId: 'c', draftId: 'd', reviewId: 'r', textSha256: 'x', text: '冻结正文', projectDir: '', plan: { chapterTitle: '章名', predecessorChapterId: 'ch1', predecessorRevisionId: 'rev1', stateChanges: [] } }] };
  const calls = [];
  let registered;
  let nextResult = { ok: true, value: { status: 'unconfirmed', reason: '决定记录失败' } };
  plugin.apply({
    inject: (names, cb) => cb({ remote: { actionCards: { act: async (...args) => { calls.push(args); return nextResult; } } } }),
    slots: { inject: (name, cb) => cb(), register: (spec, component) => { if (spec.id === '@local/dsh-writing:formal-adopt') registered = component; return () => {}; } },
  });
  const props = { sessionId: 'session-1', useProjection: name => name === 'actionCards' ? cards : previews };
  react.beginRender();
  let tree = registered(props);
  buttonsOf(tree).find(button => button.props['data-formal-adopt'] === 'verify').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  react.beginRender();
  tree = registered(props);
  assert.ok(textOf(tree).includes('结果待核对'));
  const recover = buttonsOf(tree).find(button => button.props['data-formal-adopt'] === 'recover');
  assert.ok(recover, '结果待核对时必须出现核对结果按钮');
  nextResult = { ok: true, value: { status: 'settled', decision: { phase: 'author_adopted' } } };
  recover.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  react.beginRender();
  tree = registered(props);
  assert.ok(textOf(tree).includes('已采用'));
  assert.equal(buttonsOf(tree).length, 0);
  assert.equal(calls[1][2], 'recover_result');
});


test('仅试读：无计划、无提案也能看到冻结全文；有计划和卡片时不重复显示', async () => {
  const { plugin } = await loadClient();
  const previews = { previews: [
    { previewId: 'p-old', continuationId: 'c1', draftId: 'd1', reviewId: 'r1', textSha256: 'sha256:old', text: '旧版正文。' },
    { previewId: 'p-new', continuationId: 'c1', draftId: 'd1', reviewId: 'r1', textSha256: 'sha256:new', text: '当前版冻结全文。' },
    { previewId: 'p-plan', continuationId: 'c2', draftId: 'd2', reviewId: 'r2', textSha256: 'sha256:plan', text: '有计划的正文。', plan: { chapterTitle: '章', predecessorChapterId: 'p', predecessorRevisionId: 'r', stateChanges: [] } },
  ] };
  const only = plugin.selectFormalSlot({ proposals: {}, decisions: {} }, previews, {});
  assert.equal(only.length, 1);
  assert.equal(only[0].previewId, 'p-new');
  assert.equal(only[0].status, 'preview');
  assert.equal(only[0].text, '当前版冻结全文。');
  assert.equal(only[0].textSha256, 'sha256:new');
  assert.equal(plugin.formalStatusLabel(only[0].status), '仅试读');
  const cards = { proposals: { c1: { callId: 'c1', action: 'writing-formal-adopt', details: { previewId: 'p-new' } } }, decisions: {} };
  const withCard = plugin.selectFormalSlot(cards, previews, {});
  assert.deepEqual(withCard, only, '旧的无效提案不能遮住试读，也不生成可核对的卡');
  const genuineCard = { proposals: { c2: { callId: 'c2', action: FORMAL_ACTION, details: { previewId: 'p-plan' } } }, decisions: {} };
  const withPlan = plugin.selectFormalSlot(genuineCard, previews, {});
  assert.equal(withPlan.filter(item => item.previewId === 'p-plan').length, 1);
  assert.equal(withPlan.find(item => item.previewId === 'p-plan').status, 'pending');
  const newer = { previews: [...previews.previews, { previewId: 'p-newer', continuationId: 'c1', draftId: 'd3', reviewId: 'r3', textSha256: 'sha256:newer', text: '更新版正文。' }] };
  const after = plugin.selectFormalSlot({ proposals: {}, decisions: {} }, newer, {});
  assert.equal(after.length, 1);
  assert.equal(after[0].previewId, 'p-newer');
  assert.ok(!after.some(item => item.previewId === 'p-new'));
});

test('仅试读在真实 slot 渲染：显示正文和版本号，不出现采用/核对按钮', async () => {
  const { plugin, react } = await loadClient();
  const previews = { previews: [{ previewId: 'p-only', continuationId: 'c', draftId: 'd', reviewId: 'r', turn: 3, textSha256: 'sha256:only', text: '冻结全文，仅试读。' }] };
  let registered;
  plugin.apply({
    inject: (names, cb) => cb({ remote: { actionCards: { act: async () => ({ ok: true, value: { status: 'unconfirmed' } }) } } }),
    slots: { inject: (name, cb) => cb(), register: (spec, component) => { if (spec.id === '@local/dsh-writing:formal-adopt') registered = component; return () => {}; } },
  });
  const wrongCard = { proposals: { bad: { action: FORMAL_ACTION, details: { previewId: 'p-only' } } }, decisions: {} };
  const props = { sessionId: 's', turn: { turn: 3 }, useProjection: name => name === 'actionCards' ? wrongCard : previews };
  react.beginRender();
  const tree = registered(props);
  const text = textOf(tree);
  assert.ok(text.includes('仅试读'));
  assert.ok(text.includes('冻结全文，仅试读。'));
  assert.ok(text.includes('sha256:only'));
  assert.equal(buttonsOf(tree).length, 0);
});

test('审核结果文案不再指向 writing_adopt', async () => {
  const tools = await readFile(new URL('../dist/adapters/desktop/tools.js', import.meta.url), 'utf8');
  assert.ok(tools.includes('正式采用只能在卡片上由作者亲自确认'));
  assert.ok(!tools.includes('正式采用需要 writing_adopt 且由作者确认'));
});

test('首章只读 slot 按宿主 TurnLocation 选稿，旧轮不串版，无预览的保存轮不重复', async () => {
  const { plugin } = await loadClient();
  const registered = new Map();
  plugin.apply({
    inject: () => undefined,
    slots: { inject: (_name, cb) => cb(), register: (spec, component) => { registered.set(spec.id, component); return () => {}; } },
  });
  const opening = registered.get('@local/dsh-writing:opening-trial');
  assert.equal(typeof registered.get('@local/dsh-writing:formal-adopt'), 'function');
  const texts = ['第一段。\r\n\r\n  第二段。  ', '修订版。', '重写版。'];
  const byTurn = Object.fromEntries(texts.map((text, index) => [index + 1,
    [{ callId: `call-${index}`, draftId: `opening-${index}`, chapterTitle: '回窑', text }]]));
  const props = (turn, view = { byTurn }) => ({ turn: { turn }, useProjection: (name, selector) => {
    assert.equal(name, 'writingOpeningTrial');
    return selector(view);
  } });
  // All three previews are already in the live projection while reviewing the old turns.
  for (const turn of [3, 1, 2, 1]) {
    const tree = opening(props(turn));
    const row = tree.props.children[0];
    assert.equal(row.props['data-opening-trial'], 'preview');
    assert.equal(row.props['data-opening-draft-id'], `opening-${turn - 1}`);
    assert.equal(row.props.children.find(child => child.type === 'pre').props.children[0], texts[turn - 1]);
    assert.equal(buttonsOf(tree).length, 0);
  }
  for (const turn of [4, 5, undefined, '1']) assert.equal(opening(props(turn)), null);
  assert.equal(opening(props(1, { preview: { text: '旧结构的全会话稿' } })), null);
});
