/**
 * F2 只读资料夹具：作者长期人物资料与情节线薄台账。
 *
 * 内容沿用 0.2.11 只读原型的八章／六章夹具（参考\资料原型\tests\support），
 * 只改为当前测试宿主可直接注册的作品结构；不是小说正文，也不进运行包。
 */

export const profileChapters = {
  '第001章-封信.md': '铺子关门前，柳嫂托夏箬转交一封信。夏箬把封口朝上放进布袋，说只交给收信人。',
  '第002章-代收.md': '邻人自称是柳嫂叫他来的。夏箬把匣往怀里拢了拢：“她没说换人，我得等她一句话。”',
  '第003章-棚号.md': '青舟说记不清棚号。夏箬递给他一张空纸：“先去问明白，不记得就别写。”',
  '第004章-写册.md': '里头都是熟人，夏箬却照旧把经手的包裹写进册里。',
  '第005章-指人.md': '柳嫂当面改口，说交给她指着的伙计。夏箬看看二人，这才把匣推给伙计。',
  '第006章-结账.md': '掌柜对伙计说欠款已经结清。夏箬那时在街尾收布，没听见。',
  '第007章-扶匣.md': '夏箬帮人把木匣搬上船，等那人在船里扶稳，才松手。',
  '第008章-避雨.md': '雨下透了。夏箬在药铺檐下等青舟来接她。',
};

export const profileAlternateChapters = {
  '第001章-另交.md': '平行版里，柳嫂写了收条，夏箬才把各封信分给两个来人。',
};

/** 作者有意挑过的少量资料；不从关键词或全文自动生成。 */
export function exampleProfiles(index) {
  const mark = (id, order, topics, observation, counterpart, branch = 'main') => {
    const chapter = index.chapters.find(x => x.branchId === branch && x.order === order);
    if (chapter === undefined) throw new Error(`No example source for ${branch}/${order}`);
    const quote = (branch === 'main' ? profileChapters : profileAlternateChapters)[chapter.file.split('/').at(-1)];
    if (quote === undefined) throw new Error(`No example prose for ${chapter.file}`);
    return { id, topics, ...(counterpart === undefined ? {} : { counterpart }), observation,
      basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote } };
  };
  const notes = [
    mark('letter-seal', 1, ['托付'], '接过封好的信，先顾封口与收信人。'),
    mark('liu-claim', 2, ['托付'], '别人代传柳嫂的意思时，她当时先守原约，等柳嫂本人开口。', '柳嫂'),
    mark('zhou-shed', 3, ['托付'], '青舟拿不准时，她当时让他先问清，没有替他填一个棚号。', '青舟'),
    mark('book-before-leaving', 4, ['托付', '盘账'], '那一回她照记经手，即使屋里都是熟人。'),
    mark('liu-clarified', 5, ['托付'], '柳嫂本人当面指明能交给谁，她就接住了改口；守约并不意味着不能变通。', '柳嫂'),
    mark('hold-until-ready', 7, ['托付'], '人在船里扶稳以后她才松手，留意的是对方实际接稳没有。'),
    mark('rain-by-shop', 8, ['避雨'], '雨下透了的这一回，她留在药铺檐下等人。'),
  ];
  if (index.branches.some(x => x.id === 'alternate')) notes.push(
    mark('other-version', 1, ['托付'], '另一个版本里凭收条分信。', '柳嫂', 'alternate'));
  return { version: 1, projectId: index.projectId, characters: [
    { id: 'xiaruo', name: '夏箬', aliases: ['箬姐'], notes },
    { id: 'qingzhou', name: '青舟', notes: [mark('cannot-recall', 3, ['托付'], '他当时直接说棚号记不清，没有装作知道。')] },
  ] };
}

export const ledgerChapters = {
  '第001章-借钱.md': '阿棠向药铺借三十钱，答应天黑前还。',
  '第002章-托包.md': '阿棠把封好的油纸包交给青舟，托他送给柳嫂。',
  '第003章-还一笔.md': '药铺今日只收到十钱，剩下二十钱仍记在阿棠名下。',
  '第004章-问路.md': '青舟把船撑到上湾，问收网的人柳嫂在哪。那人只听说她往北堤走。',
  '第005章-结账.md': '掌柜点清剩下二十钱，说阿棠的药钱结清了。',
  '第006章-卖鱼.md': '鱼贩把自己的油纸包放在船头，拆开是两尾鱼。',
};

export const ledgerAlternateChapters = { '第001章-改道.md': '柳嫂从船上接了包，当场收进木匣。' };

export function exampleLedger(index) {
  const source = (branchId) => branchId === 'main' ? ledgerChapters : ledgerAlternateChapters;
  const checkpoint = (chapterOrder, progress, pending, branchId = 'main') => {
    const chapter = index.chapters.find(x => x.branchId === branchId && x.order === chapterOrder);
    if (chapter === undefined) throw new Error(`Missing example chapter ${branchId}/${chapterOrder}`);
    const quote = source(branchId)[chapter.file.split('/').at(-1)];
    if (quote === undefined) throw new Error(`Missing quote for ${chapter.file}`);
    return { branchId, chapterOrder, basis: { chapterId: chapter.id, revisionId: chapter.revisionId, quote }, progress, pending };
  };
  const medicine = { id: 'medicine', title: '归还药钱', checkpoints: [
    checkpoint(1, '借了三十钱并答应天黑前还。', ['归还三十钱']),
    checkpoint(3, '只还了十钱，二十钱仍记在阿棠名下。', ['还有二十钱未还']),
    checkpoint(5, '掌柜点清剩下二十钱，明确说账结清。', []),
  ] };
  const parcel = { id: 'parcel', title: '送油纸包', checkpoints: [
    checkpoint(2, '青舟收了封好的包，受托送给柳嫂。', ['包还没交到柳嫂手上']),
    checkpoint(4, '青舟到上湾问到北堤这个去向，尚未写到见柳嫂。', ['仍要找到柳嫂并交包']),
  ] };
  if (index.branches.some(x => x.id === 'alternate')) {
    parcel.checkpoints.push(checkpoint(1, '平行版本中柳嫂已接包入匣。', [], 'alternate'));
  }
  return { version: 1, projectId: index.projectId, lines: [medicine, parcel] };
}
