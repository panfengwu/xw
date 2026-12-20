// 全线 04B C 线测试夹具：全部为自造合成材料（人名、地名、措辞与数值均与任务包样本不同），
// 只用于本线测试；不读取任务附件、不访问网络、不写真实宿主。
import assert from 'node:assert/strict';

export function ok(result, label = '') {
  assert.equal(result?.ok, true, `${label} 期望成功，实得 ${JSON.stringify(result)}`);
  return result.value;
}

export function bad(result, code, label = '') {
  assert.equal(result?.ok, false, `${label} 期望失败，实得 ${JSON.stringify(result)}`);
  assert.equal(typeof result.code, 'string', `${label} 失败必须带机器码`);
  if (code !== undefined) assert.equal(result.code, code, `${label} 失败码不符：${JSON.stringify(result)}`);
  if ('message' in result) {
    assert.equal(typeof result.message, 'string');
    assert.ok(!/[\r\n]/.test(result.message), '失败说明应为短句，不回显正文');
  }
  return result.code;
}

export function clone(value) {
  return structuredClone(value);
}

export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

export function snapshot(value) {
  return JSON.stringify(value);
}

export const C_PLACES = Object.freeze(['临河城', '石桥镇', '青坳']);
export const C_PEOPLE = Object.freeze(['阿棠', '老邬', '阿涧']);
export const C_PACT_TEXT = '南岸的晒场重新议定用场规矩。';
export const C_LETTER_TEXT = '临河城的同益号改到初九收麻，只要四十捆。';
export const C_LETTER_FRAGMENT = '同益号改到初九收麻';

/** C1：跨三百年、每 10800 日续订一次的稀疏规则；只计日的数值按验收要求沿用 10800/108000。 */
export function sparseWorld(patch = {}) {
  return {
    places: ['临河城', '石桥镇'],
    roads: [],
    initial: { pact: 0 },
    rules: [{
      id: 'PACT',
      first: 10800,
      last: 108000,
      every: 10800,
      key: 'pact',
      delta: 1,
      place: '石桥镇',
      text: C_PACT_TEXT,
    }],
    facts: [],
    notices: [],
    ...patch,
  };
}

export function sparseInput(through, worldPatch = {}, inputPatch = {}) {
  return {
    through,
    place: '石桥镇',
    people: ['阿棠', '老邬'],
    world: sparseWorld(worldPatch),
    ...inputPatch,
  };
}

/** C2：临河城→石桥镇的岭道 2 日；第 108000 日发信，阿棠在石桥镇于 108002 确收。 */
export function letterWorld(patch = {}) {
  return {
    places: ['临河城', '石桥镇', '青坳'],
    roads: [{
      id: 'R-RIDGE', from: '临河城', to: '石桥镇', days: 2, open: 108000, close: 108010,
    }],
    initial: {},
    rules: [],
    facts: [{
      id: 'F-LETTER',
      at: 108000,
      place: '临河城',
      text: C_LETTER_TEXT,
      readerAt: null,
    }],
    notices: [{
      id: 'N-LETTER',
      fact: 'F-LETTER',
      holder: '阿棠',
      to: '石桥镇',
      depart: 108000,
      received: 108002,
      fragment: C_LETTER_FRAGMENT,
    }],
    stays: [{ person: '阿棠', place: '石桥镇', start: 107990, end: 108005 }],
    ...patch,
  };
}

export function letterInput(through = 108002, worldPatch = {}, inputPatch = {}) {
  return {
    through,
    place: '石桥镇',
    people: ['阿棠', '老邬', '阿涧'],
    world: letterWorld(worldPatch),
    ...inputPatch,
  };
}

/** C3：院外→屋内一道木门；门内（阿棠）可见院外（老邬）的手、只听部分；反方向无见闻。 */
export function doorSpace(patch = {}) {
  return {
    spots: ['院外', '屋内'],
    at: { 阿棠: '屋内', 老邬: '院外' },
    views: [
      { from: '屋内', to: '院外', sight: true, hearing: 'partial' },
      { from: '院外', to: '屋内', sight: false, hearing: 'none' },
    ],
    moves: [{ from: '院外', to: '屋内', open: false }],
    ...patch,
  };
}

export function doorInput(spacePatch = {}, inputPatch = {}) {
  return {
    through: 108002,
    place: '石桥镇',
    people: ['阿棠', '老邬'],
    space: doorSpace(spacePatch),
    ...inputPatch,
  };
}
