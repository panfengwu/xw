---
name: writing-character-knowledge
description: 人物所知：谁看见、听清、被告知、猜到或误信了什么，现在信不信、记不记得。用于写前查证和按人物取用，不把全知事实送给角色。
---

# 人物所知

只记正文明确写出的获知，不从故事事实推断人物一定知道。

## 三件事分开

- **怎么知道**：亲见 `witnessed`、亲耳听见 `heard`、被告知 `told`、猜到 `guessed`、误信 `misbelieved`、未知 `unknown`。
- **信不信**：`believes` / `doubts` / `rejects` / `unknown`。
- **记不记得**：`remembers` / `forgot` / `uncertain` / `unknown`。

正文没写“现在还记得”，就留 `unknown`，不要替人物补记忆。猜中、听岔、误信都不能记成亲历。

## 采用时记

在 `writing_preview` / `writing_adopt` 的 `knowledgeChanges` 里提交，每条必须有这一版正文的 `basisQuote`：

```json
{
  "holder": "丙",
  "content": "甲说“这件事我替他担着”",
  "acquisition": "heard",
  "belief": "unknown",
  "memory": "unknown",
  "perceivedText": "这件事我替他担着",
  "source": "甲",
  "topics": ["担责"],
  "basisQuote": "丙从门边走过，只听见甲说：“这件事我替他担着。”"
}
```

- `holder`、`content`、`acquisition` 必填；`belief`、`memory` 没交代就省略。
- `perceivedText` 只放角色实际感知到的那一小段，而且必须原样出现在 `basisQuote` 里。原句同时写了别人的私念或全知叙述时，不要整句放进 `perceivedText`。
- 更新同一条认知（后来忘了、信了、又不信了）带 `knowledgeId` 或 `recordId` 追加，不覆盖旧事件。
- 只有正式采用才写入；试稿、预览和人物试演都不改变人物所知。

## 写前查

- 主写手核证用 `writing_knowledge_query`，`view: "writer"`：可以看全部相关人物、完整原句和历史。
- 要给人物或人物子 Agent 看，用 `view: "character"`，必须给 `holder` 和本场 `continuationId`。它只返回这个人自己的记录，不带完整原句，也不带别人的记录。
- 角色视图只返回本人实际感知的 `perceivedText`。**没有记下这一片段时，记录会被扣留，不能拿写手摘要代替。**
- 获知依据待核（`file_changed`/读不到/原句找不到）或这个人已明确 `memory: "forgot"` 时，角色视图只显示状态，不投旧内容。
- `acquiredAt` 是最初获知的依据，`updatedAt` 是后来信念/记忆变化的依据；后者的原句不能给前者作证，也不能因为后章写了“忘了”就把旧话标成已核实。
- `continuationId` 把查询限定到这条支线、这个前章及更早；回查早先那场时，后来才发生的告知不会提前出现。
- 查不到只代表没有找到依据，**不代表这个人一定不知道**。不要拿故事事实替角色补全，也不要把“没查到”写成“他不知道”。

## 本版测试场景

甲替乙担责；乙不知情；丙只听见半句；丁猜到但不确定。正式采用后：

- 主写手视图能看到完整原句，包括叙述里乙的私念；
- 甲查到自己做的，记得；
- 乙查不到；
- 丙只拿到听见的半句，没有乙的私念，也没有完整原句；
- 丁的获知方式是猜到，不是亲见；
- 后来有一章明确告诉乙，乙在新接点才查到；回查早先那场仍查不到；
- 只有写在试稿里的“告诉乙”，不改变人物所知。
