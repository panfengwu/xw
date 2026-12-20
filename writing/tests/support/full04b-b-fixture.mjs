/**
 * 全线 04B B 线测试夹具：人名、短句、日数全部由本文件自造。
 * 不是真实作品，也不取自任务包的合成输入（避免生产/测试硬编码样本答案）。
 *
 * 场景设定（纯合成）：山脚小镇上一间修钟铺。主角阮青禾跟着骆伯学修钟；
 * 柏婶管后院的旧伞骨；阿荞是后来才露面的人。所有人、事、日期都与任务包样本无关。
 */

export const NAMES = Object.freeze({
  hero: '阮青禾',
  aunt: '柏婶',
  uncle: '骆伯',
  newcomer: '阿荞',
  visitor: '石六',
});

export const LINES = Object.freeze({
  heroHistory: '青禾跟着骆伯学了三年修钟，一直用铺里的旧工具。',
  heroWish: '青禾想用这两个月攒下的工钱，自己去城里配一套修钟的细工具。',
  heroLater: '青禾把攒下的一部分工钱先借给了隔壁的孩子看病。',
  heroFuture: '青禾要等开春才把修好的座钟挂到门口。',
  heroDoing: '青禾正在给一只旧座钟上油。',
  heroEarly: '青禾九岁那年头一回摸到细锉刀。',
  heroFeeling: '青禾有点后悔把工钱先借了出去。',
  heroPlan2: '青禾打算下个月去问城里的铺子要不要帮工。',
  auntErrand: '柏婶要在晌午前把后院的旧伞骨数清。',
  auntSuspicion: '柏婶私下猜青禾已经打算盘下街口的铺面。',
  auntRumor: '街坊里有人说，钟铺年底要换东家。',
  auntPlan: '柏婶打算过了中秋就回娘家住一阵。',
  uncleHistory: '骆伯年轻时在县城钟楼里做过两年学徒。',
  uncleErrand: '骆伯要在入秋前把后屋的漏瓦换掉。',
  uncleAway: '骆伯离铺的那几日把欠下的酒钱还清了。',
  uncleReturn: '骆伯回来的那天，把修好的怀表交给了石六。',
  uncleFuture: '骆伯入冬后要收一个徒弟。',
  qiaoBackstory: '阿荞小时候在渡口帮人补过渔网。',
  qiaoNow: '阿荞这天要把一筐旧铜片送到钟铺。',
  qiaoFuture: '阿荞下个月要去邻县学做秤。',
  qiaoFuture2: '阿荞过了年还要回渡口一趟。',
  sharedLiteral: '明天一早先把门口的招牌擦一遍。',
});

/** 造一条 life 条目；默认 basis 为 fixed，kind:'unknown' 时按入口要求用 unknown。 */
export function entry(holder, at, kind, text, extra = {}) {
  const base = { holder, at, kind, text, basis: kind === 'unknown' ? 'unknown' : 'fixed' };
  return { ...base, ...extra };
}

/** 一条合法的 saying：半听、不认源、不知隐意（入口的 saying 载荷完整）。 */
export function saying(holder, at, text, extra = {}) {
  return {
    holder,
    at,
    kind: 'saying',
    text,
    basis: 'rumor',
    heard: 'half',
    origin: 'in-world',
    sourceKnown: false,
    meaningKnown: false,
    ...extra,
  };
}

/** 测试用：数组合法。深冻结后交给被测函数，若其改入参会在严格模式下抛错。 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** 取 plan.people 中某人的输出（找不到即测试夹具错误，直接抛出）。 */
export function personOf(plan, name) {
  const found = plan.people.find(person => person.name === name);
  if (found === undefined) throw new Error(`测试夹具：plan.people 中找不到 ${name}`);
  return found;
}

export function lifeOf(plan, name) {
  return personOf(plan, name).life;
}

export function lifeTextsOf(plan, name) {
  return lifeOf(plan, name).map(item => item.text);
}

export function allLifeTexts(plan) {
  return plan.people.flatMap(person => person.life.map(item => item.text));
}

export function threadTexts(plan, holder) {
  const rows = plan.threads[holder];
  return rows === undefined ? [] : rows.map(item => item.text);
}
