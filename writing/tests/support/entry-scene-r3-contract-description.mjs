/**
 * R3-3 noticedBy 参数说明的语义检查器（只读帮助函数；由
 * entry-scene-r3-tool-contract.test.mjs 对“普通 apply 实际注册工具对象”的
 * parameters.properties.changes.items.properties.noticedBy.description 调用）。
 *
 * 不读源码注释、不读技能文本：调用方必须传入从已注册工具对象读到的说明字符串。
 * 以核心语义（默认无人、显式列名完整条件、未列者不补全、保留地点按收件人独立依据）
 * 判分，不用单个关键词的存在代替语义；返回问题清单便于修前红一次列出全部缺失项。
 */
export function noticedByDescriptionProblems(raw) {
  const problems = [];
  const fail = message => { problems.push(message); };
  if (typeof raw !== 'string') return ['noticedBy.description 不是字符串'];
  const text = raw.trim();
  if (text.length < 80) fail(`description 只有 ${text.length} 字，不足以写清默认语义和列名条件`);
  const clauses = text.split(/[。；\n]+/u).map(item => item.trim()).filter(Boolean);
  const anyClause = predicate => clauses.some(predicate);

  /* ---- 1. 省略 = 无人；显式 [] = 与省略同等无人；旧错误说法必须消失 ---- */
  const omitClauses = clauses.filter(s => /省略|缺省|不写|不填|未提供|不传/.test(s));
  if (!omitClauses.some(s => /(无人|没人|没有人|不通知|不会通知|仅[^，。；\n]{0,12}(本人|变化者|自己)|只[^，。；\n]{0,12}(本人|变化者|自己))/.test(s))) {
    fail('未写明“省略 noticedBy = 无人注意到（仅变化者本人知道自己的变化）”');
  }
  if (!/(仅|只)[^。；\n]{0,12}(变化者|本人|自己)[^。；\n]{0,12}(知道|知|记得|清楚)/.test(text)) {
    fail('未写明省略时“仅变化者本人知道自己的变化”（不是通知其他 saw 接收者）');
  }
  if (!anyClause(s => /(省略|缺省|不写|不填)/.test(s) && /\[\s*\]/.test(s)
    && /(无人|没人|没有人|同样|一致|等同|同效|都)/.test(s))) {
    fail('未把“省略”与“显式 noticedBy:[]”放在同一默认语义里说清（两者都应为无人）');
  }
  if (!anyClause(s => /\[\s*\]/.test(s) && /(无人|没人|没有人|不通知|不会通知)/.test(s))) {
    fail('未写明“显式 noticedBy:[] = 无人注意到”');
  }
  const compact = text.replace(/\s+/gu, '');
  if (compact.includes('省略=该ref的全部saw接收者') || compact.includes('省略＝该ref的全部saw接收者')) {
    fail('仍保留旧文案“省略=该 ref 的全部 saw 接收者”');
  }
  if (/(?:省略|缺省)[^。；\n]{0,20}(?:=|＝|即|表示|视为|等同(?:于)?|等于)[^。；\n]{0,16}(?:该\s*ref\s*的\s*)?(?:全部|所有|全体)[^。；\n]{0,12}(?:saw|接收者|收件人|看见|收到|投递|deliver)/iu.test(text)) {
    fail('仍把省略写成自动通知全部 saw 接收者/所有收件人');
  }
  if (/(?:省略|缺省)[^。；\n]{0,18}(?:全部|所有人|全体)[^。；\n]{0,12}(?:saw|接收者|收件人)/iu.test(text)) {
    fail('省略附近仍出现“全部 saw 接收者/收件人”的旧语义');
  }
  for (const clause of clauses.filter(s => /(省略|缺省)/.test(s) && /(全部|所有|每位|每个)/.test(s)
    && /(saw|接收者|收件人|看见|收到)/.test(s))) {
    if (!/(不会|不自动|不再|不能|并非|不是|不得|无人|没有)/.test(clause)) {
      fail(`省略所在句仍像是要通知“全部/每个 saw 接收者”：${clause}`);
    }
  }

  /* ---- 2. 显式列名的完整条件 ---- */
  if (!anyClause(s => /ref/i.test(s) && /saw/i.test(s) && /(deliveries|投递|转送|发送)/i.test(s)
    && /(同次|同一|本次|该次)/.test(s))) {
    fail('未写清显式列名只限“同次 deliveries 中针对同一 ref 的 saw 接收者”');
  }
  if (!anyClause(s => /(完整|看全)/.test(s) && /(动作|外显|fragment|片段|text|内容)/.test(s))) {
    fail('未写清列名须收到“完整动作/完整外显”，不是只看片段');
  }
  if (!anyClause(s => /(完整|看全)/.test(s) && /actionText/i.test(s) && /speak/i.test(s))) {
    fail('未写清“带 actionText 的 speak”须收到完整 actionText');
  }
  if (!/actionText/i.test(text)) fail('未点名 actionText（带动作的 speak 的完整外显动作）');
  if (!anyClause(s => /(只见|只看见|只看到|只看|只收到|仅收到|仅见)/.test(s) && /片段/.test(s)
    && /(拒绝|blocked|不派|不能|不得|无效|不算|不构成)/i.test(s))) {
    fail('未写清“只见片段（未看全）却列入 noticedBy 会被拒绝”');
  }
  const recognized = anyClause(s => /recognizedFrom/i.test(s) && /actor/i.test(s))
    || anyClause(s => /(已认源|认源|认出)/.test(s) && /(actor|来源|来源者)/.test(s));
  if (!recognized) fail('未写清列名须“已认源（recognizedFrom 为该 actor）”');
  if (!anyClause(s => /(未认源|没有认源|未认出|没认出)/.test(s)
    && /(拒绝|blocked|不派|不能|不得)/i.test(s))) {
    fail('未写清未认源者不能列入 noticedBy');
  }
  if (!/(不含|不包括|不得包含|不能包含|不得列|不能列|除)[^。；\n]{0,6}本人/.test(text)
    && !/本人(?:除外|不得|不能)/.test(text)) {
    fail('未写清 noticedBy 不含本人');
  }
  if (!/(不重复|不得重复|不能重复|不可重复|无重复|去重)/.test(text)) {
    fail('未写清 noticedBy 不重复');
  }
  if (!/(在场|本场|people)/i.test(text)) {
    fail('未写清被列者须在场（属于本场 people）');
  }

  /* ---- 3. 未列者不更新不补全 ---- */
  if (!anyClause(s => /未列/.test(s) && /(不更新|不会更新|不补全|不得更新|不会补全)/.test(s))) {
    fail('未写清“未列 noticedBy 的人不更新 present、不补全变化”');
  }
  if (!anyClause(s => /未列/.test(s) && /present/i.test(s))) {
    fail('未点明未列者不更新 present');
  }

  /* ---- 4. 不合格列名 fail-closed、不能重抽 ---- */
  if (!anyClause(s => /(拒绝|blocked)/i.test(s)
    && /(不能重抽|不可重抽|不得重抽|不能重新抽|不重抽|无法重抽)/.test(s)
    && /(片段|未认源|只听|未收到|noticedBy|列名)/i.test(s))) {
    fail('未写清列名不合格会 fail-closed 拒绝、且不能重抽（不能换名单再试）');
  }
  if (!/(不能重抽|不可重抽|不得重抽|不能重新抽|不重抽|无法重抽)/.test(text)) {
    fail('未写明“不能重抽”');
  }

  /* ---- 5. 保留地点：不能仅凭 noticedBy 获得他人独占的保留地点，按收件人各自独立依据 ---- */
  const reservedClauses = clauses.filter(s => /reserved|保留/i.test(s));
  if (reservedClauses.length === 0) fail('未写保留地点（reserved）限制');
  if (!reservedClauses.some(s => /(location|地点|位置)/i.test(s))) {
    fail('未写清保留限制针对“显式 location 命中 author reserved”');
  }
  if (!reservedClauses.some(s => /(每个|每位|各个|逐一|各自|都须|均须|所有被列)/.test(s)
    && /(依据|知道|获知|来源|凭据)/.test(s))) {
    fail('未写清“每个被列注意到/被通知的收件人都要有各自独立依据”');
  }
  if (!/(独立|各自)/.test(text)) fail('未写清被通知收件人须有“独立”依据');
  if (!reservedClauses.some(s => /noticedBy/i.test(s)
    && /(不构成|不算|不能|不足以|并非|不等|并不|不是)/.test(s))) {
    fail('未写清“仅被列入 noticedBy 不构成获得保留地点的依据”');
  }
  if (!reservedClauses.some(s => /(冲突|拒绝|conflict|blocked|不得|不能|缺依据)/i.test(s))) {
    fail('未写清缺独立依据时会被拒绝（fail-closed）');
  }
  if (!/(他人|别人|其他)/.test(text) || !/(独占|专属|未公开|保密|独有)/.test(text)) {
    fail('未写清 noticedBy 不能让人获得“他人独占的保留地点”');
  }
  return problems;
}
