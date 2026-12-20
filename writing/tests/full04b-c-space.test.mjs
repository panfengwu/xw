// 全线 04B C3：局部空间 spot→spot 的见闻矩阵映射到人→人完整有向矩阵；
// 改开门/注意者/位置/可达范围；可达≠亲收；full04bCanMove 通路开关。
// 合成材料：院外/屋内、阿棠/老邬/阿涧（自造）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFull04bWorld, full04bCanMove, full04bReachFromSpace,
} from '../dist/application/full04b-c-world.js';
import {
  bad, clone, deepFreeze, doorInput, doorSpace, letterWorld, ok,
} from './support/full04b-c-fixtures.mjs';

test('C3 方向矩阵：门内可见抬手、只听部分；反方向无见闻；未列方向默认无见闻', () => {
  const reach = ok(full04bReachFromSpace(deepFreeze(doorSpace()), ['阿棠', '老邬']));
  assert.deepEqual(reach, [
    { from: '阿棠', to: '老邬', sight: true, hearing: 'partial' },
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
  ]);
  // 只改 people 顺序：行序按 people 的 from 外层、to 内层。
  const reversed = ok(full04bReachFromSpace(doorSpace(), ['老邬', '阿棠']));
  assert.deepEqual(reversed, [
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
    { from: '阿棠', to: '老邬', sight: true, hearing: 'partial' },
  ]);

  // 第三位阿涧在院外：同处院外但未列 院外→院外 → 互无见闻（不凭同场共享）。
  const space = doorSpace();
  space.at['阿涧'] = '院外';
  const three = ok(full04bReachFromSpace(space, ['阿棠', '老邬', '阿涧']));
  assert.equal(three.length, 6, '3 人应有 3×2 条无自环有向行');
  assert.ok(three.every((row) => row.from !== row.to));
  assert.deepEqual(three, [
    { from: '阿棠', to: '老邬', sight: true, hearing: 'partial' },
    { from: '阿棠', to: '阿涧', sight: true, hearing: 'partial' },
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
    { from: '老邬', to: '阿涧', sight: false, hearing: 'none' },
    { from: '阿涧', to: '阿棠', sight: false, hearing: 'none' },
    { from: '阿涧', to: '老邬', sight: false, hearing: 'none' },
  ]);

  // 补一条 院外→院外 的“注意者”：只让同处院外的老邬与阿涧互相可见可闻；阿棠那一侧不变。
  space.views.push({ from: '院外', to: '院外', sight: true, hearing: 'clear' });
  const noticed = ok(full04bReachFromSpace(space, ['阿棠', '老邬', '阿涧']));
  assert.deepEqual(noticed.filter((row) => row.from !== '阿棠' && row.to !== '阿棠'), [
    { from: '老邬', to: '阿涧', sight: true, hearing: 'clear' },
    { from: '阿涧', to: '老邬', sight: true, hearing: 'clear' },
  ]);
  assert.deepEqual(
    noticed.filter((row) => row.from === '阿棠' || row.to === '阿棠'),
    three.filter((row) => row.from === '阿棠' || row.to === '阿棠'),
  );
});

test('C3 改一个方向只改一格：sight 与 hearing 各自独立，未列方向静默', () => {
  const space = doorSpace();
  space.views[0] = { from: '屋内', to: '院外', sight: false, hearing: 'partial' };
  const first = ok(full04bReachFromSpace(space, ['阿棠', '老邬']));
  assert.deepEqual(first, [
    { from: '阿棠', to: '老邬', sight: false, hearing: 'partial' },
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
  ]);

  // 再给反方向只开“看得见”、听不见：视觉与听觉互不代替。
  space.views[1] = { from: '院外', to: '屋内', sight: true, hearing: 'none' };
  const second = ok(full04bReachFromSpace(space, ['阿棠', '老邬']));
  assert.deepEqual(second, [
    { from: '阿棠', to: '老邬', sight: false, hearing: 'partial' },
    { from: '老邬', to: '阿棠', sight: true, hearing: 'none' },
  ]);
});

test('C3 改开门只改通路：见闻矩阵不变；full04bCanMove 随开关变；不可绕过 open:false 与写反方向', () => {
  const closed = doorSpace();
  const opened = doorSpace({ moves: [{ from: '院外', to: '屋内', open: true }] });
  assert.deepEqual(
    ok(full04bReachFromSpace(closed, ['阿棠', '老邬'])),
    ok(full04bReachFromSpace(opened, ['阿棠', '老邬'])),
    '只改通路开关不得改见闻矩阵',
  );
  assert.equal(full04bCanMove(closed, '院外', '屋内'), false);
  assert.equal(full04bCanMove(opened, '院外', '屋内'), true);
  // 有向：开了外→内的门，不会自动给内→外。
  assert.equal(full04bCanMove(opened, '屋内', '院外'), false);
  const both = doorSpace({
    moves: [
      { from: '院外', to: '屋内', open: true },
      { from: '屋内', to: '院外', open: true },
    ],
  });
  assert.equal(full04bCanMove(both, '屋内', '院外'), true);
  // 原地不算移动；未知地点/缺资料/非法资料一律 false（fail closed）。
  assert.equal(full04bCanMove(opened, '院外', '院外'), true);
  assert.equal(full04bCanMove(opened, '院外', '后山'), false);
  assert.equal(full04bCanMove(opened, '院外', 1), false);
  assert.equal(full04bCanMove({}, '院外', '屋内'), false);
  assert.equal(full04bCanMove(null, '院外', '屋内'), false);

  // 不可绕过：另一条两段全开的绕行路也在，但直达通路明确 open:false → 仍不可达。
  const bypass = {
    spots: ['院外', '檐下', '屋内'],
    at: { 阿棠: '屋内', 老邬: '院外' },
    views: [],
    moves: [
      { from: '院外', to: '檐下', open: true },
      { from: '檐下', to: '屋内', open: true },
      { from: '院外', to: '屋内', open: false },
    ],
  };
  assert.equal(full04bCanMove(bypass, '院外', '檐下'), true);
  assert.equal(full04bCanMove(bypass, '檐下', '屋内'), true);
  assert.equal(full04bCanMove(bypass, '院外', '屋内'), false);
  // 同一通路不能一开一关并立来“绕过”：重复通路 → conflict，canMove 也 false。
  const duplicate = doorSpace({
    moves: [
      { from: '院外', to: '屋内', open: false },
      { from: '院外', to: '屋内', open: true },
    ],
  });
  bad(full04bReachFromSpace(duplicate, ['阿棠', '老邬']), 'conflict');
  assert.equal(full04bCanMove(duplicate, '院外', '屋内'), false);
});

test('C3 位置与见闻随 at 改变：开门本身不移动人；人进屋后矩阵/positions 才按新 at 重算', () => {
  const opened = doorSpace({ moves: [{ from: '院外', to: '屋内', open: true }] });
  const before = ok(buildFull04bWorld(doorInput({ moves: [{ from: '院外', to: '屋内', open: true }] })));
  assert.deepEqual(before.positions, { 阿棠: '屋内', 老邬: '院外' });
  assert.deepEqual(before.reach, [
    { from: '阿棠', to: '老邬', sight: true, hearing: 'partial' },
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
  ]);
  assert.equal(full04bCanMove(opened, '院外', '屋内'), true, '门开了，但人还在原处');

  // 第二拍：老邬进了屋（只改 at）。同处屋内但没列 屋内→屋内 → 互无见闻。
  const moved = doorSpace({
    moves: [{ from: '院外', to: '屋内', open: true }],
    at: { 阿棠: '屋内', 老邬: '屋内' },
  });
  const after = ok(buildFull04bWorld(doorInput({
    moves: [{ from: '院外', to: '屋内', open: true }],
    at: { 阿棠: '屋内', 老邬: '屋内' },
  })));
  assert.deepEqual(after.positions, { 阿棠: '屋内', 老邬: '屋内' });
  assert.deepEqual(after.reach, [
    { from: '阿棠', to: '老邬', sight: false, hearing: 'none' },
    { from: '老邬', to: '阿棠', sight: false, hearing: 'none' },
  ]);

  // 补“注意者” 屋内→屋内 之后才互相看见听清；不自动授予全场。
  moved.views.push({ from: '屋内', to: '屋内', sight: true, hearing: 'clear' });
  const noticed = ok(full04bReachFromSpace(moved, ['阿棠', '老邬']));
  assert.deepEqual(noticed, [
    { from: '阿棠', to: '老邬', sight: true, hearing: 'clear' },
    { from: '老邬', to: '阿棠', sight: true, hearing: 'clear' },
  ]);
});

test('C3 可达≠亲收：能进门、能看见听见，不等于拿到收件人的片段；确收只按 received/stays', () => {
  // 门开着、两向全见全闻，老邬可走到阿棠身边；但信只是到了（received=null）→ 无片段。
  const world = letterWorld();
  world.notices[0].received = null;
  const opened = doorSpace({
    moves: [{ from: '院外', to: '屋内', open: true }],
    views: [
      { from: '屋内', to: '院外', sight: true, hearing: 'clear' },
      { from: '院外', to: '屋内', sight: true, hearing: 'clear' },
    ],
  });
  const arrived = ok(buildFull04bWorld({
    through: 108002,
    place: '石桥镇',
    people: ['阿棠', '老邬'],
    world,
    space: opened,
  }));
  assert.equal(arrived.notices[0].arrival, 108002);
  assert.equal(arrived.notices[0].received, null);
  assert.deepEqual(arrived.receivedBy, {});
  assert.equal(full04bCanMove(opened, '院外', '屋内'), true);
  assert.deepEqual(arrived.positions, { 阿棠: '屋内', 老邬: '院外' });
  assert.deepEqual(arrived.reach, [
    { from: '阿棠', to: '老邬', sight: true, hearing: 'clear' },
    { from: '老邬', to: '阿棠', sight: true, hearing: 'clear' },
  ]);

  // 确收后：只有阿棠收到；老邬即使能走进屋、能看见听见阿棠，也不在 receivedBy。
  const received = ok(buildFull04bWorld({
    through: 108002,
    place: '石桥镇',
    people: ['阿棠', '老邬'],
    world: clone(letterWorld()),
    space: opened,
  }));
  assert.deepEqual(Object.keys(received.receivedBy), ['阿棠']);
  assert.equal(Object.hasOwn(received.receivedBy, '老邬'), false);
  assert.equal(received.receivedBy['阿棠'][0].fragment, '同益号改到初九收麻');
  assert.ok(!JSON.stringify(received.receivedBy).includes('四十捆'));
  // reach 与 receivedBy 并存，互不替代。
  assert.equal(received.reach.length, 2);
  assert.equal(received.reach[0].hearing, 'clear');
  assert.equal(received.positions['老邬'], '院外');
});

test('C3 space 校验与上限：spots/at/views/moves 的形状、引用与规模', () => {
  const people = ['阿棠', '老邬'];
  // spots 空 / 17 个超限；16 个到限可接受（单人 → 无自环 → 0 行）。
  bad(full04bReachFromSpace(doorSpace({ spots: [] }), people), 'invalid');
  bad(full04bReachFromSpace(doorSpace({ spots: Array.from({ length: 17 }, (_, index) => `点${index}`) }), people), 'limit');
  const sixteen = doorSpace({
    spots: Array.from({ length: 16 }, (_, index) => `点${index}`),
    at: { 阿棠: '点0' },
    views: [],
    moves: [],
  });
  assert.deepEqual(ok(full04bReachFromSpace(sixteen, ['阿棠'])), []);

  // 8 人 → 8×7=56 行（全员院外，院外→院外 clear）；9 人 → limit；0 人/重名。
  const eightPeople = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
  const eightAt = Object.fromEntries(eightPeople.map((name) => [name, '院外']));
  const eightSpace = doorSpace({
    at: eightAt,
    views: [{ from: '院外', to: '院外', sight: true, hearing: 'clear' }],
  });
  const matrix = ok(full04bReachFromSpace(eightSpace, eightPeople));
  assert.equal(matrix.length, 56);
  assert.ok(matrix.every((row) => row.from !== row.to && row.sight === true && row.hearing === 'clear'));
  assert.deepEqual(matrix[0], { from: '甲', to: '乙', sight: true, hearing: 'clear' });
  assert.deepEqual(matrix[55], { from: '辛', to: '庚', sight: true, hearing: 'clear' });
  bad(full04bReachFromSpace(eightSpace, [...eightPeople, '壬']), 'limit');
  bad(full04bReachFromSpace(eightSpace, []), 'invalid');
  bad(full04bReachFromSpace(eightSpace, ['甲', '甲']), 'conflict');

  // people 不在 at。
  bad(full04bReachFromSpace(doorSpace(), ['阿棠', '阿涧']), 'invalid');

  // at 指向不存在的 spot / at 不是对象 / at 含访问器。
  const badAt = doorSpace();
  badAt.at['老邬'] = '后院';
  bad(full04bReachFromSpace(badAt, people), 'invalid');
  bad(full04bReachFromSpace(doorSpace({ at: [] }), people), 'invalid');
  const getterAt = doorSpace();
  Object.defineProperty(getterAt, 'at', { enumerable: true, get() { return { 阿棠: '屋内', 老邬: '院外' }; } });
  bad(full04bReachFromSpace(getterAt, people), 'invalid');

  // views 必须是 spot 名（不是人名）：拿人名当 from/to → 未知 spot → invalid。
  const badViewSpot = doorSpace();
  badViewSpot.views.push({ from: '阿棠', to: '老邬', sight: true, hearing: 'clear' });
  bad(full04bReachFromSpace(badViewSpot, people), 'invalid');
  // hearing 枚举 / sight 布尔 / 重复方向 / 缺 views / 额外键。
  const badHearing = doorSpace();
  badHearing.views[0].hearing = 'loud';
  bad(full04bReachFromSpace(badHearing, people), 'invalid');
  const badSight = doorSpace();
  badSight.views[0].sight = 'yes';
  bad(full04bReachFromSpace(badSight, people), 'invalid');
  const dupView = doorSpace();
  dupView.views.push({ ...dupView.views[0] });
  bad(full04bReachFromSpace(dupView, people), 'conflict');
  const missingViews = doorSpace();
  delete missingViews.views;
  bad(full04bReachFromSpace(missingViews, people), 'invalid');
  const extraView = doorSpace();
  extraView.views[0].note = 'x';
  bad(full04bReachFromSpace(extraView, people), 'invalid');
  const extraSpace = doorSpace();
  extraSpace.extra = 1;
  bad(full04bReachFromSpace(extraSpace, people), 'invalid');

  // moves 错型 / 重复 / 未知 spot。
  const badMove = doorSpace();
  badMove.moves[0].open = 1;
  bad(full04bReachFromSpace(badMove, people), 'invalid');
  const dupMove = doorSpace();
  dupMove.moves.push({ ...dupMove.moves[0] });
  bad(full04bReachFromSpace(dupMove, people), 'conflict');
  const badMoveSpot = doorSpace();
  badMoveSpot.moves[0].to = '后院';
  bad(full04bReachFromSpace(badMoveSpot, people), 'invalid');

  // 不给 space → build 的 reach 与 positions 均为 null。
  const noSpace = ok(buildFull04bWorld({ through: 1, place: '石桥镇', people: ['阿棠'] }));
  assert.equal(noSpace.reach, null);
  assert.equal(noSpace.positions, null);

  // at 可多列非本场人物：其 spot 仍须合法，但不出现在 reach/positions。
  const extraAt = doorSpace();
  extraAt.at['阿涧'] = '院外';
  extraAt.views.push({ from: '院外', to: '院外', sight: true, hearing: 'clear' });
  const extraAtView = ok(buildFull04bWorld({
    through: 1, place: '石桥镇', people: ['阿棠', '老邬'], space: extraAt,
  }));
  assert.deepEqual(extraAtView.positions, { 阿棠: '屋内', 老邬: '院外' });
  assert.equal(extraAtView.reach.length, 2);
  assert.ok(extraAtView.reach.every((row) => row.from !== '阿涧' && row.to !== '阿涧'));
});
