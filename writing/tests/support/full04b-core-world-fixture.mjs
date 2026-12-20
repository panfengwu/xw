/**
 * 全线 04B 主控集成用的离线合成世界夹具（自造假名/假事，只供测试）。
 * 不读任务包、不是真实作品；可按 overrides 改截止/通行/收件/规则初值等做对照。
 */

export const DYE_MD = [
  '# 合成资料（离线测试，不是作品）',
  '',
  '林月禾是槐桥镇林家染坊的长女，擅调色，买东西爱占点便宜。',
  '她想拿自己的钱试染一缸细布，这话还没对人说过。',
  '林广是月禾的父亲，染坊还是他做主。',
  '冯嫂管晒布。她想趁午后带儿子去拜木匠，师傅还没答应收人。',
  '冯嫂猜林广已把染坊交给了月禾。月禾没听过这话。',
  '韩五在后巷等人开门，车上还有两捆湿布。',
  '三百年前，镇上辟出一块公晒场。每隔三十年重订一次公约。',
  '槐桥和县城之间送信，走岭路单程要两天。',
  '县城的春和号改到初八收布，只收六十匹。',
  '林家的南架在公晒场里。临后巷的木门关着，门上的小窗只开了一条缝。',
  '',
].join('\n');

/** 跨三百年的稀疏规则：每 10800 日续订一次，从第 10800 日起、至 108000 止。 */
export function dyeWorld(overrides = {}) {
  const world = {
    places: ['槐桥', '县城'],
    roads: [{ id: 'ling-road', from: '县城', to: '槐桥', days: 2, open: 108000, close: 108010 }],
    initial: { renewals: 0 },
    rules: [{
      id: 'covenant', first: 10800, last: 108000, every: 10800, key: 'renewals', delta: 1,
      place: '槐桥', text: '公晒场重订公约。', quote: '每隔三十年重订一次公约。',
    }],
    facts: [
      {
        id: 'south-rack', at: 107900, place: '槐桥',
        text: '林家的南架在公晒场里。临后巷的木门关着，门上的小窗只开了一条缝。', readerAt: null,
        quote: '林家的南架在公晒场里。',
      },
      {
        id: 'chunhe-change', at: 108000, place: '县城',
        text: '县城的春和号改到初八收布，只收六十匹。', readerAt: null,
        quote: '县城的春和号改到初八收布，只收六十匹。',
      },
    ],
    notices: [{
      id: 'chunhe-letter', fact: 'chunhe-change', holder: '冯嫂', to: '槐桥',
      depart: 108000, received: 108002, fragment: '春和号改到初八收布',
    }],
    stays: [
      { person: '冯嫂', place: '槐桥', start: 107990, end: 108005 },
      { person: '林月禾', place: '槐桥', start: 107990, end: 108010 },
      { person: '韩五', place: '槐桥', start: 108000, end: 108010 },
    ],
  };
  return mergeDeep(world, overrides);
}

export function mergeDeep(base, override) {
  if (override === undefined) return structuredClone(base);
  if (override === null) return null;
  if (Array.isArray(override) || typeof override !== 'object') return structuredClone(override);
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)
      && base !== null && typeof base === 'object' && !Array.isArray(base) && key in base) {
      out[key] = mergeDeep(base[key], value);
    } else {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

/** S1（林月禾、冯嫂都在晒场，互相看得见听得清）。 */
export const S1_SPACE = {
  spots: ['晒场'],
  at: { 林月禾: '晒场', 冯嫂: '晒场' },
  views: [{ from: '晒场', to: '晒场', sight: true, hearing: 'clear' }],
};

/** S3（韩五在后巷，冯嫂在门内暗处）：韩五→冯嫂 可见、只听部分；冯嫂→韩五 不可见、听不到。 */
export const S3_SPACE = {
  spots: ['晒场', '门内', '门外后巷'],
  at: { 冯嫂: '门内', 韩五: '门外后巷' },
  views: [
    { from: '门外后巷', to: '门内', sight: true, hearing: 'partial' },
    { from: '门内', to: '门外后巷', sight: false, hearing: 'none' },
  ],
  moves: [{ from: '门外后巷', to: '门内', open: true }, { from: '门内', to: '门外后巷', open: true }],
};

export const CH1 = '第一章 接据\n\n七月初二清早，林广出门前把月禾叫住：这两日，南架上先晒哪家的布，你排。月禾应下，手里还攥着昨日记的账。\n';
export const CH2_A = '第二章 蓝缸先试\n\n林月禾说：“这口蓝缸我今天先试一缸细布。” 冯嫂没有拦她，只把晒场的竹竿收了一捆。\n';
export const CH2_B = '第二章 先收南架\n\n林月禾说：“这口蓝缸我今天先试一缸细布。” 话虽如此，她还是先去了公晒场，把南架上林家的布收了。\n';
export const CH3 = '第三章 门缝之后\n\n韩五抬手推开木门。冯嫂这才看清他车上还有两捆湿布，也看见他手里那封县城来的信。\n';
