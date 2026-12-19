/**
 * R1-4 领域返修单测：保留事项原样泄漏冲突 + unknown doing 的现状边界 + NOTE 澄清。
 * 只导入编译产物 ../dist/domain/entry-scene.js；合成材料全部自造，不读写作品文件、不调模型。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ENTRY_LIFE_NOTE,
  activeEntryDoing,
  entryBasisCounts,
  entryReservedConflict,
  entrySceneProjection,
  validateEntryBrief,
} from '../dist/domain/entry-scene.js';

const RESERVED = '暗格里的当票·未告知37';
const SAFE = '与此无关的普通条目';

const BUCKET_OF = {
  history: 'history',
  feeling: 'feelings',
  plan: 'plans',
  doing: 'doing',
  saying: 'sayings',
  obligation: 'obligations',
  unknown: 'unknowns',
};

function conflictMessage(person, reserved) {
  return `第 ${person} 位人物的生活条目与第 ${reserved} 项作者保留事项重复或包含，可能把未告知的答案交给演员；请改写为未决问题或删除该条，不要照抄保留事项`;
}

function minimal(overrides = {}) {
  return {
    at: '腊月初三申时',
    place: '青石埠渡口茶棚',
    protagonist: '甲',
    locked: [],
    reserved: [],
    people: [{ name: '甲', life: [] }],
    ...overrides,
  };
}

function oneLife(life, overrides = {}) {
  return minimal({ people: [{ name: '甲', life }], ...overrides });
}

function emptyLife(parts = {}) {
  return {
    history: [], feelings: [], plans: [], doing: [], sayings: [], obligations: [], unknowns: [],
    ...parts,
  };
}

function manualView(reserved, people) {
  return {
    at: '申时',
    place: '茶棚',
    protagonist: people[0].name,
    locked: [],
    reserved,
    people,
    reach: [],
  };
}

function expectOk(raw) {
  const result = validateEntryBrief(raw);
  assert.equal(result.ok, true, result.ok ? '' : `意外失败：${result.code} / ${result.message}`);
  return result.value;
}

function expectConflict(raw, person, reserved, forbidden = []) {
  const result = validateEntryBrief(raw);
  assert.equal(result.ok, false, '应因保留事项泄漏被拒绝');
  assert.equal(result.code, 'conflict');
  assert.equal(result.message, conflictMessage(person, reserved));
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'ok']);
  for (const token of forbidden) {
    assert.equal(result.message.includes(token), false, `message 泄露了输入：${token}`);
    assert.equal(JSON.stringify(result).includes(token), false, `失败结果泄露了输入：${token}`);
  }
  return result;
}

/** 七类 life 的合法条目；text 可换成任意字符串（调用方保证内容合法）。 */
function itemFor(kind, text, counterparty = '乙') {
  if (kind === 'history' || kind === 'feeling' || kind === 'plan' || kind === 'doing') {
    return { kind, text, basis: 'proposal' };
  }
  if (kind === 'saying') {
    return {
      kind: 'saying', text, basis: 'rumor', heard: 'whole', origin: 'in-world',
      sourceKnown: false, meaningKnown: false, belief: 'unknown',
    };
  }
  if (kind === 'obligation') {
    return {
      kind: 'obligation', text, basis: 'proposal', debtKind: 'debt', role: 'debtor',
      counterparty, status: 'open',
    };
  }
  return { kind: 'unknown', text, basis: 'unknown' };
}

/* -------------------------------------------------------------------------- */
/* 1. K1：保留答案照抄进本人 unknown 即冲突；message 只用序号                  */
/* -------------------------------------------------------------------------- */

test('entryReservedConflict（K1）：保留答案照抄进本人 unknown → conflict；message 只有序号，不回显原文/姓名', () => {
  const raw = oneLife([{ kind: 'unknown', text: RESERVED, basis: 'unknown' }], { reserved: [RESERVED] });
  const result = expectConflict(raw, 1, 1, [RESERVED, '未知', '当票']);
  assert.equal(JSON.stringify(result).includes('甲'), false, 'message 不回显人物姓名');

  // 直接检验导出函数：同一份合法视图把 unknown 文本换成保留答案即命中。
  const safe = expectOk(oneLife([{ kind: 'unknown', text: '不知道那张旧当票后来归了谁', basis: 'unknown' }], {
    reserved: [RESERVED],
  }));
  assert.equal(entryReservedConflict(safe), undefined, '未与 reserved 重叠的 unknown 不误杀');
  const view = structuredClone(safe);
  view.people[0].life.unknowns[0].text = RESERVED;
  assert.deepEqual(entryReservedConflict(view), { person: 1, reserved: 1, kind: 'unknown', field: 'text' });
  assert.equal(validateEntryBrief(raw).ok, false);
});

test('entryReservedConflict：相等判定先做 LF/trim/压缩连续空白归一，再比较', () => {
  const reserved = '换秤人\n的  身份\t留到下一章';
  const text = '  换秤人 的 身份 留到下一章  ';
  const raw = oneLife([{ kind: 'history', text, basis: 'proposal' }], { reserved: [reserved] });
  expectConflict(raw, 1, 1, [text.trim(), reserved.trim()]);

  const view = manualView([reserved], [{
    name: '甲',
    life: emptyLife({ history: [{ text, basis: 'proposal' }] }),
  }]);
  assert.deepEqual(entryReservedConflict(view), { person: 1, reserved: 1, kind: 'history', field: 'text' });

  // CRLF 与 CR 同样是换行；归一后应相等。
  const crlf = oneLife([{ kind: 'plan', text: '\r换秤人 的 身份 留到下一章\r\n', basis: 'proposal' }], {
    reserved: [reserved],
  });
  expectConflict(crlf, 1, 1);

  // 仅空白不同、但归一后不同（中间多出实质文字）不因“相似”被误判。
  const different = oneLife([{ kind: 'history', text: '换秤人 的 身份 还没查清', basis: 'proposal' }], {
    reserved: [reserved],
  });
  assert.equal(validateEntryBrief(different).ok, true);
});

test('entryReservedConflict：较短一方 ≥4 字且互为包含即冲突；<4 字不因包含误杀（相等仍冲突）', () => {
  // 生活文本更短、被 reserved 包含。
  expectConflict(
    oneLife([{ kind: 'doing', text: '当票藏在夹墙里', basis: 'proposal' }], {
      reserved: ['当票藏在夹墙里·未告知37'],
    }),
    1, 1,
  );
  // reserved 更短、被生活文本包含。
  expectConflict(
    oneLife([{ kind: 'feeling', text: '那张当票藏在夹墙里，没人来赎', basis: 'proposal' }], {
      reserved: ['当票藏在夹墙里'],
    }),
    1, 1,
  );
  // 恰好 4 字仍算冲突。
  expectConflict(
    oneLife([{ kind: 'plan', text: '当票在夹墙里藏着', basis: 'proposal' }], {
      reserved: ['夹墙里藏'],
    }),
    1, 1,
  );
  // 3 字包含不冲突。
  const shortContained = oneLife([{ kind: 'history', text: '当票藏在夹墙里', basis: 'proposal' }], {
    reserved: ['夹墙里'],
  });
  assert.equal(validateEntryBrief(shortContained).ok, true);
  assert.equal(entryReservedConflict(expectOk(shortContained)), undefined);
  // 2 字包含不冲突（反向亦然）。
  const twoChars = oneLife([{ kind: 'history', text: '当票藏在夹墙里', basis: 'proposal' }], {
    reserved: ['夹墙'],
  });
  assert.equal(validateEntryBrief(twoChars).ok, true);
  // 但短文本与 reserved 完全相等（<4 字也一样）要冲突：相等不看长度门槛。
  expectConflict(
    oneLife([{ kind: 'history', text: '夹墙', basis: 'proposal' }], { reserved: ['夹墙'] }),
    1, 1,
  );
  expectConflict(
    oneLife([{ kind: 'unknown', text: '夹墙里', basis: 'unknown' }], { reserved: ['夹墙里'] }),
    1, 1,
  );
});

test('entryReservedConflict：七类 life 的 text 全检查；obligation.counterparty 单独命中亦冲突', () => {
  const kinds = ['history', 'feeling', 'plan', 'doing', 'saying', 'obligation', 'unknown'];
  for (const kind of kinds) {
    const raw = oneLife([itemFor(kind, RESERVED)], { reserved: [RESERVED] });
    expectConflict(raw, 1, 1, [RESERVED, '当票']);

    // 用同一合法形状的视图单独验证命中的桶 / kind / field。
    const safe = expectOk(oneLife([itemFor(kind, SAFE)], { reserved: [RESERVED] }));
    const view = structuredClone(safe);
    view.people[0].life[BUCKET_OF[kind]][0].text = RESERVED;
    assert.deepEqual(
      entryReservedConflict(view),
      { person: 1, reserved: 1, kind, field: 'text' },
      `${kind} 的 text 应被检查`,
    );
  }

  // obligation 的 counterparty 也是交付文本：只把对方写成 reserved 也要拒绝。
  const rawCounterparty = oneLife([itemFor('obligation', '欠着茶钱', RESERVED)], { reserved: [RESERVED] });
  expectConflict(rawCounterparty, 1, 1, [RESERVED, '当票']);
  const safeCounterparty = expectOk(oneLife([itemFor('obligation', '欠着茶钱', '乙')], {
    reserved: [RESERVED],
  }));
  const view = structuredClone(safeCounterparty);
  view.people[0].life.obligations[0].counterparty = RESERVED;
  assert.deepEqual(entryReservedConflict(view), { person: 1, reserved: 1, kind: 'obligation', field: 'counterparty' });

  // 各 basis（fixed/proposal/rumor/unknown）都检查：换 basis 不会绕过。
  for (const basis of ['fixed', 'proposal', 'unknown']) {
    const raw = oneLife([{ kind: 'feeling', text: RESERVED, basis }], { reserved: [RESERVED] });
    expectConflict(raw, 1, 1, [RESERVED]);
  }
  const rumor = oneLife([itemFor('saying', RESERVED)], { reserved: [RESERVED] });
  expectConflict(rumor, 1, 1, [RESERVED]);
});

test('entryReservedConflict：按人→桶→条→reserved 顺序返回第一处；消息用第 N 位/第 M 项', () => {
  const reserved = ['甲甲乙乙丙丙', '丁丁戊戊己己'];

  // history 在 feelings 之前：即使 feelings 的文本更早写在对象字面量里，也先报 history。
  const view = manualView(reserved, [
    {
      name: '甲',
      life: emptyLife({
        feelings: [{ text: '丁丁戊戊己己', basis: 'proposal' }],
        history: [{ text: '前言甲甲乙乙丙丙后语', basis: 'proposal' }],
      }),
    },
    { name: '乙', life: emptyLife({ unknowns: [{ text: '丁丁戊戊己己', basis: 'unknown' }] }) },
  ]);
  assert.deepEqual(entryReservedConflict(view), { person: 1, reserved: 1, kind: 'history', field: 'text' });

  // 第一位人物没有命中时，才轮到第二位；reserved 的序号取第 2 项。
  const secondPerson = manualView(reserved, [
    { name: '甲', life: emptyLife({ unknowns: [{ text: '与此无关的旧事', basis: 'unknown' }] }) },
    { name: '乙', life: emptyLife({ unknowns: [{ text: '丁丁戊戊己己', basis: 'unknown' }] }) },
  ]);
  assert.deepEqual(entryReservedConflict(secondPerson), { person: 2, reserved: 2, kind: 'unknown', field: 'text' });

  // 同一文本同时命中两项 reserved 时，取 reserved 中更靠前的一项。
  const both = manualView(reserved, [{
    name: '甲',
    life: emptyLife({ unknowns: [{ text: '先甲甲乙乙丙丙再丁丁戊戊己己', basis: 'unknown' }] }),
  }]);
  assert.deepEqual(entryReservedConflict(both), { person: 1, reserved: 1, kind: 'unknown', field: 'text' });

  // validateEntryBrief 的 message 用同样序号，且不回显原文/姓名。
  const raw = {
    at: '腊月初三申时',
    place: '青石埠渡口茶棚',
    protagonist: '甲',
    locked: [],
    reserved: ['第一项保留线不动', RESERVED],
    people: [
      { name: '甲', life: [] },
      { name: '乙', life: [{ kind: 'unknown', text: RESERVED, basis: 'unknown' }] },
    ],
  };
  expectConflict(raw, 2, 2, [RESERVED, '乙', '甲']);

  // 没有 reserved 时永远不冲突（空数组）。
  assert.equal(entryReservedConflict(manualView([], [{
    name: '甲', life: emptyLife({ unknowns: [{ text: RESERVED, basis: 'unknown' }] }),
  }])), undefined);
});

/* -------------------------------------------------------------------------- */
/* 2. 正例：未决问题 / 普通 unknown / 传闻与书外掌故不得误杀                   */
/* -------------------------------------------------------------------------- */

function positiveBrief() {
  return {
    at: '腊月初三申时',
    place: '青石埠渡口茶棚',
    protagonist: '沈砚',
    locked: ['沈砚不知道新秤是谁换的'],
    reserved: ['换秤人的身份留到下一章'],
    people: [
      {
        name: '沈砚',
        life: [
          { kind: 'history', text: '在码头做过三年账房', basis: 'fixed', quote: '沈砚在码头做过三年账房' },
          { kind: 'feeling', text: '近来一听秤砣响就心慌', basis: 'proposal' },
          { kind: 'plan', text: '打算把旧账本送去茶棚', basis: 'proposal' },
          { kind: 'doing', text: '手边摊着一本旧账', basis: 'fixed', quote: '正坐在茶棚角落里翻旧账本' },
          {
            kind: 'saying', text: '听人说新秤称得偏轻', basis: 'rumor', heard: 'whole',
            origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown',
          },
          {
            kind: 'saying', text: '“灯下有约”的半句旧话', basis: 'rumor', heard: 'half',
            origin: 'in-world', sourceKnown: false, meaningKnown: false, belief: 'unknown',
          },
          {
            kind: 'obligation', text: '手头还欠着茶钱', basis: 'fixed', quote: '欠柳娘三日的茶钱',
            debtKind: 'debt', role: 'debtor', counterparty: '柳娘', status: 'open',
          },
          { kind: 'unknown', text: '不知道那张旧当票后来归了谁', basis: 'unknown' },
          { kind: 'doing', text: '有一桩没想明白的旧事，手里停着活', basis: 'unknown' },
        ],
      },
      {
        name: '柳娘',
        life: [
          { kind: 'history', text: '守了这间茶棚十二年', basis: 'proposal' },
          {
            kind: 'saying', text: '前朝相公在此系舟的掌故', basis: 'rumor', heard: 'whole',
            origin: 'real-world', sourceKnown: false, meaningKnown: false, belief: 'rejects',
          },
          { kind: 'unknown', text: '不知道新砣是谁送来的', basis: 'unknown' },
        ],
      },
    ],
  };
}

test('正例：未决问题、普通 unknown、传闻/半听/书外掌故与 reserved 不重叠 → 原样保留、不误杀', () => {
  const raw = positiveBrief();
  const snapshot = structuredClone(raw);
  const view = expectOk(raw);
  assert.deepEqual(raw, snapshot, '校验不得改写输入');
  assert.equal(entryReservedConflict(view), undefined);
  assert.deepEqual(entryBasisCounts(view), { fixed: 3, proposal: 3, rumor: 3, unknown: 3 });

  const shen = view.people[0].life;
  const liu = view.people[1].life;
  // unknown / 未决问题、unknown doing 一条都不许删。
  assert.deepEqual(shen.unknowns, [{ text: '不知道那张旧当票后来归了谁', basis: 'unknown' }]);
  assert.deepEqual(shen.doing.map(item => [item.text, item.basis]), [
    ['手边摊着一本旧账', 'fixed'],
    ['有一桩没想明白的旧事，手里停着活', 'unknown'],
  ]);
  assert.deepEqual(liu.unknowns, [{ text: '不知道新砣是谁送来的', basis: 'unknown' }]);

  // 传闻/半听/书外掌故及全部属性仍在原位（没有因新增校验被删或被改标）。
  assert.equal(shen.sayings.length, 2);
  assert.deepEqual(shen.sayings[1], {
    text: '“灯下有约”的半句旧话', basis: 'rumor', heard: 'half', origin: 'in-world',
    sourceKnown: false, meaningKnown: false, belief: 'unknown',
  });
  assert.equal(liu.sayings.length, 1);
  assert.deepEqual(liu.sayings[0], {
    text: '前朝相公在此系舟的掌故', basis: 'rumor', heard: 'whole', origin: 'real-world',
    sourceKnown: false, meaningKnown: false, belief: 'rejects',
  });
  assert.equal(shen.obligations[0].role, 'debtor');
  assert.equal(shen.obligations[0].counterparty, '柳娘');

  // 白名单投影仍把本人的未知与说法原样带去；另一人的私事不在这个人的包里。
  const projection = entrySceneProjection(view);
  const shenProjection = projection.people[0].life;
  assert.equal(shenProjection.unknowns.includes('不知道那张旧当票后来归了谁'), true);
  assert.equal(shenProjection.doing.some(item => item.text === '有一桩没想明白的旧事，手里停着活'
    && item.basis === 'unknown'), true, 'unknown doing 留在 life.doing（只是不进 situation.doing）');
  assert.equal(JSON.stringify(projection.people[0]).includes('不知道新砣是谁送来的'), false);
  assert.equal(JSON.stringify(projection.people[1]).includes('不知道那张旧当票后来归了谁'), false);
  assert.equal(JSON.stringify(projection.people[0]).includes('“灯下有约”'), true);
  assert.equal(JSON.stringify(projection.people[0]).includes('real-world'), true);
});

test('边界：reserved 只比较交付文本，不比较 quote；locked 与生活文本相同也不触发', () => {
  // quote 不进演员包，不是“交给演员的文本”：即使与 reserved 相同也不按泄漏拒绝。
  const quoteOnly = oneLife(
    [{ kind: 'history', text: '账房旧事一桩', basis: 'fixed', quote: '原文里的保留句' }],
    { reserved: ['原文里的保留句'] },
  );
  const view = expectOk(quoteOnly);
  assert.equal(entryReservedConflict(view), undefined);
  assert.equal(view.people[0].life.history[0].quote, '原文里的保留句');
  assert.equal(JSON.stringify(entrySceneProjection(view)).includes('原文里的保留句'), false, 'quote 不进演员包');

  // locked 与生活文本一致、并不等于 reserved 泄漏；reserved 才是“未告知答案”。
  const lockedOverlap = oneLife(
    [{ kind: 'history', text: '在码头做过三年账房', basis: 'proposal' }],
    { reserved: ['换秤人的身份留到下一章'], locked: ['在码头做过三年账房'] },
  );
  assert.equal(validateEntryBrief(lockedOverlap).ok, true);

  // 未给 reserved（空数组）时，任何 life 文本都不受此规则限制。
  const noReserved = oneLife([{ kind: 'unknown', text: RESERVED, basis: 'unknown' }], { reserved: [] });
  assert.equal(validateEntryBrief(noReserved).ok, true);
});

/* -------------------------------------------------------------------------- */
/* 3. activeEntryDoing：unknown basis 不冒充此刻现状，但仍保留在 life.doing   */
/* -------------------------------------------------------------------------- */

test('activeEntryDoing：只取 fixed/proposal 的 doing；unknown doing 留在 life.doing 与投影，不被删', () => {
  const raw = oneLife([
    { kind: 'doing', text: '正在灶间翻晒一篮干鱼', basis: 'fixed' },
    { kind: 'doing', text: '正把炉火拨旺', basis: 'proposal' },
    { kind: 'doing', text: '尚不确定的取物动作19', basis: 'unknown' },
  ]);
  const view = expectOk(raw);
  const life = view.people[0].life;
  assert.deepEqual(life.doing.map(item => [item.text, item.basis]), [
    ['正在灶间翻晒一篮干鱼', 'fixed'],
    ['正把炉火拨旺', 'proposal'],
    ['尚不确定的取物动作19', 'unknown'],
  ]);

  const active = activeEntryDoing(life);
  assert.deepEqual(active, [
    { text: '正在灶间翻晒一篮干鱼', basis: 'fixed' },
    { text: '正把炉火拨旺', basis: 'proposal' },
  ]);
  assert.notEqual(active, life.doing, '返回新数组，不是原数组的别名');

  // 改返回的数组不影响 life.doing；unknown 原位仍在。
  active.push({ text: '不该出现的推送', basis: 'proposal' });
  assert.equal(life.doing.length, 3);
  assert.equal(life.doing[2].text, '尚不确定的取物动作19');
  assert.equal(life.doing[2].basis, 'unknown');
  assert.equal(activeEntryDoing(life).length, 2, '再次调用不受上次返回值修改影响');

  // 全 unknown 的 doing → 空（situation.doing 不应凭空获得现状）；原 life.doing 仍在。
  const allUnknown = expectOk(oneLife([{ kind: 'doing', text: '还在犹豫要不要开口', basis: 'unknown' }]));
  assert.deepEqual(activeEntryDoing(allUnknown.people[0].life), []);
  assert.equal(allUnknown.people[0].life.doing.length, 1);

  // 投影仍保留 unknown doing（供 actor-context 决定是否进 situation.doing；不在本文件删）。
  const projected = entrySceneProjection(view).people[0].life.doing;
  assert.equal(projected.length, 3);
  assert.deepEqual(projected[2], { text: '尚不确定的取物动作19', basis: 'unknown' });

  // 空 doing 返回空数组。
  assert.deepEqual(activeEntryDoing(expectOk(oneLife([])).people[0].life), []);
});

/* -------------------------------------------------------------------------- */
/* 4. ENTRY_LIFE_NOTE 的 R1 澄清（旧关键词必须全保留）                         */
/* -------------------------------------------------------------------------- */

test('ENTRY_LIFE_NOTE：保留旧关键词并追加 entryLife.doing/situation.doing、basis=unknown、noticedChanges/audible 澄清', () => {
  assert.equal(typeof ENTRY_LIFE_NOTE, 'string');
  assert.equal(ENTRY_LIFE_NOTE.includes('\n'), false, 'note 必须仍是单段，便于嵌入演员材料');
  for (const old of [
    'history 是你本人的经历',
    'feelings、plans 是你先前的情绪和打算',
    '不等于已经做成',
    'doing 是你入场时手头正在做的事',
    '不等于必须继续',
    'sayings 只是你听过的说法或典故',
    '读过原书', '知道出处', '懂得隐意',
    'origin=real-world 是书外掌故，不是本世界已发生的历史',
    'obligations 的 debtKind', 'role', 'counterparty', 'status',
    '不得说反或换人',
    'unknowns 是你不知道的事，不得当作事实或自行补全',
    'basis=fixed 仅指材料已定',
    'proposal 是经作者本场确认的提议、不是既有史实',
    'rumor 未经核实',
    'unknown 不得自行补全',
    'perceived 才是本拍之前现场实际听见、看见的片段',
    '未列出的不要当作你经历过或听说过',
  ]) {
    assert.ok(ENTRY_LIFE_NOTE.includes(old), `旧关键词不得删：${old}`);
  }
  for (const added of [
    'entryLife.doing',
    'situation.doing',
    '入场当时（当初）在做的事',
    '此刻正在做、可以报作手头事的内容',
    'basis=unknown 的条目（含 doing）不当作既定现状或答案',
    'unknowns 只是未决问题或疑惑，不是答案',
    'noticedChanges',
    'audible',
    '只按其中列出的内容理解你已经注意到的变化与仍能听见的人',
    '不要自行补全没有列出的变化',
  ]) {
    assert.ok(ENTRY_LIFE_NOTE.includes(added), `R1 澄清缺失：${added}`);
  }
  // 旧的先后顺序不要被新追加句子打乱。
  assert.ok(ENTRY_LIFE_NOTE.indexOf('history') < ENTRY_LIFE_NOTE.indexOf('sayings'));
});
