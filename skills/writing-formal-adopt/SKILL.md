---
name: writing-formal-adopt
description: 正式卡片采用：把 Host 已生成的试稿引用提成正式采用卡，作者在对话里看到冻结正文、实际章名、故事记录与人物所知变更后亲自点击。正式写作预设使用。
---

# 正式卡片采用

1. 先完成 writing_preview，且必须传：
   - chapterTitle：本章实际章名（只填章名，不要带“第N章-”前缀）；
   - stateChanges：本章真正带来的故事记录变化，每条必须引用这一版正文里的原句 basisQuote（无变化传空数组）；
   - knowledgeChanges：本章真正带来的人物所知变化，同样每条必须有原句（无变化传空数组）；
   - relationshipChanges：本章真正带来的单方向关系变化，每条必须有原句（无变化传空数组）。
2. stateChanges 只记两类，不要记任务进度、情绪评分或作者没写进正文的打算：
   - `kind: "holding"`：物件、能力、身份或权限的现状与变化。写 `subject`、`subjectKind`（item/ability/identity/permission/other），需要时写 `owner`（归谁）、`holder`（现在在谁手里）、`usable`（yes/no/conditional/unknown）、`condition`、`state`。只写这一章实际改变或确认的那几项；没变的部分不用重抄。同一支线可以有两件同名物件：更新已有物件优先带查询返回的 `recordId`；只给名字且命中多条会报歧义，不猜；确实新建第二件同名物件时传 `newIdentity: true`。
   - `kind: "promise"`：未了结的承诺或待办。`promiseKind: "promise"` 是人物自己许下的话，`"assignment"` 是别人交代的待办；写 `promisor`、`promisee`、`content`，正文说了期限或条件才写 `terms`。
3. knowledgeChanges 只记正文明确写出的人物获知：
   - `holder`、`content`、`acquisition`（witnessed/heard/told/guessed/misbelieved/unknown）必填；`belief`（believes/doubts/rejects/unknown）、`memory`（remembers/forgot/uncertain/unknown）没写就省略，程序保持 unknown。
   - `perceivedText` 只放角色实际感知到的那一小段，而且必须原样出现在 `basisQuote` 里；原句里有别人的私念或全知叙述时，不要整句给他。没填时程序会扣留角色视图，不会拿 `content` 摘要代替。
   - 猜中、听岔、误信不能记成亲历。更新同一条认知带 `knowledgeId` 或 `recordId` 追加，不覆盖旧事件；后章的信念/记忆更新只写 `belief`/`memory`，不改最初 `content`。
4. relationshipChanges 只记单方向变化：`holder`、`target`、`aspect`、`change`、`cause` 必填；`knownByTarget` 只表示目标是否知道对方对自己的这一次变化，`yes` 时必须写 `targetKnown`；目标角色只交付有原句依据的 `targetPerception`，缺它时角色视图不出这条，主写手仍可查。`no`/`unknown` 时不写 `targetKnown`。不要因为一件事自动生成反向关系；后来的获知带 `relationshipId` 追加，不改最初变化。
5. 更新已有故事记录时，先用 writing_story_query 查到 `recordId`，在 stateChanges 里带上它。要结清、兑现、食言或免除一条旧承诺，必须同时给出 `recordId`、新的 `status`（fulfilled/broken/waived）、本章原句依据，必要时写 `note` 和 `doneBy`（实际做成的人）。正文没写归还、兑现或免除，就不要结清；后文没提也不等于已经了结。查询结果标 `[待核]` 时先回查原章，不拿旧内容当确定事实。
6. 记下 previewId，加载本 skill 后调用一次 propose_action：
   - action：writing-formal-adopt
   - title：本章实际章名
   - brief：Host 会在对话里显示这一版冻结正文、章名、前章、故事记录与人物所知变更；只有你亲自点击采用才会按这份计划提交。
   - details：{"previewId":"<上一步的 previewId>"}
7. 不要转述正文，不要重复提交，不要声称作者已点击或采用；章名/记录/正文都不在卡片参数里由模型决定。
8. 任何一步失败直接报告工具错误；不要用空参数重试。若 propose_action 返回“请先加载 writing-formal-adopt”，这是 skill 门禁：先加载本 skill，再用**同一个 previewId** 重新提卡，不算空参数重试。
