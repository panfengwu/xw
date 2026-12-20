/**
 * 全线 04B A 线测试夹具：只放自造合成短句与断言小工具。
 *
 * 这里的青岩镇、老陶坊、陶知微、祁明远、宋掌柜与相关事由全部为本文件自拟，
 * 不取自任何真实作品，也不复述任务包《合成输入.json》的人物、地点、数值或原句。
 * 生产代码不 import 本文件；测试只把它当合成输入与断言的便利层。
 */
import assert from 'node:assert/strict';

export const S = Object.freeze({
  premise: '青岩镇有座老陶坊，写窑上几口人一季开窑的日子。',
  premise2: '只改一句总述。',

  protagonist: '陶知微',
  otherName: '祁明远',
  thirdName: '阿棠',

  fixedA: '知微是青岩镇陶家的长女',
  fixedB: '她辨火色极准，却不肯在人前多话',
  delegatedA: '祁师傅的脾气与来历',
  delegatedB: '窑上几个学徒的称呼',
  reservedA: '知微最后会不会离开窑上',
  unrevealedA: '祁师傅左手旧伤和县里那桩旧案有关',
  tentativeA: '想从一窑烧裂的碗写起',
  tentativeB: '也可以先写她替宋掌柜验货',
  tentativeC: '想先写开窑前夜的一场雨',

  directionText: '先写开窑前后三天',
  directionWhy: '让读者先看见窑上的人怎么分工',
  directionUncertain: '要不要先交代祁师傅的来历',
  directionText2: '先写她替宋掌柜验货那天',
  directionWhy2: '让她的手艺先落到旁人的铺子里',
  directionUncertain2: '验完货要不要当场起争执',
  directionText3: '从宋掌柜柜台前那场争执写起',

  focusA: '从清早开窑那刻切入',
  focusB: '从验货的柜台前切入',
});

/** 断言 Full04bResult 成功并取出 value。 */
export function ok(result) {
  assert.equal(
    result !== null && typeof result === 'object' && result.ok === true,
    true,
    `期望成功，实际：${safe(result)}`,
  );
  return result.value;
}

/** 断言 Full04bResult 失败（可选精确 code），并检查 message 是非空短句。 */
export function fail(result, code) {
  assert.ok(result !== null && typeof result === 'object', `期望失败结果对象，实际：${safe(result)}`);
  assert.equal(result.ok, false, `期望失败，实际：${safe(result)}`);
  if (code !== undefined) assert.equal(result.code, code, `期望 code=${code}，实际：${safe(result)}`);
  assert.equal(typeof result.message, 'string', '失败结果应带中文短句 message');
  assert.ok(
    result.message.length > 0 && result.message.length <= 120,
    `message 应为中文短句，实际：${safe(result)}`,
  );
  return result;
}

/** 失败结果（序列化后）不得回显给定的敏感片段。 */
export function assertNoLeak(result, markers) {
  const text = safe(result);
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `失败结果不应回显敏感内容：${marker}`);
  }
}

/** 递归冻结普通数据，用来确认模块只读入参、不靠改写上一版工作。 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/** 契约里 Full04bConceptionState 的顶层键（用于确认结果没有夹带路径/宿主字段）。 */
export const STATE_KEYS = Object.freeze([
  'delegated',
  'direction',
  'fixed',
  'focus',
  'intent',
  'premise',
  'protagonist',
  'protagonistBasis',
  'reserved',
  'revision',
  'tentative',
  'unrevealed',
]);

function safe(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
