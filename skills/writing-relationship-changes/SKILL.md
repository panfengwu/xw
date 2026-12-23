---
name: writing-relationship-changes
description: 关系变化：单方向记录谁对谁的态度或做法变了、被哪件事改变、目标人物是否知道这一次变化。用于写前查证和按人物取用，不画关系图，不用共同好感度。
---

# 关系变化

一条记录只写一个方向：`甲 → 乙` 是甲怎么看/怎么对乙，不是乙怎么看甲。

## 不自动改关系

- 甲替乙担责，只说明发生了这件事；不等于甲对乙的态度变了，也不等于乙开始信任甲。
- 只有正文明确写出“谁的态度/做法变了”，才记关系变化。
- 不因为一件事同时给双方各记一条；乙开始信任甲，不会自动生成甲开始信任乙。
- 采用时只追加事件；后来变化另记，不覆盖旧记录。

## 字段

- `holder`：谁的态度/做法变了。
- `target`：对谁。
- `aspect`：`trust` 信任 / `respect` 敬重 / `affection` 亲近 / `fear` 畏惧 / `resentment` 怨恨 / `obligation` 亏欠 / `other`。
- `change`：这次变化是什么，如“开始信任”。
- `cause`：被哪件事改变。
- `knownByTarget`：**目标人物是否知道对方对自己的这一次态度变化**。
  - `yes` 时必须写 `targetKnown`：目标实际知道的那一部分。
  - `no` / `unknown` 时不要写 `targetKnown`。
- `targetPerception`：目标实际听见/看见的安全片段，必须原样出现在依据句里；可选。
- `basisQuote`：必须原样出现在这一版正文里的原句。

## 目标知不知道

- `knownByTarget` 只回答“甲知不知道乙开始信任他”，不回答“甲知不知道乙为什么信任他”。
- `yes` 也不等于知道全部：主写手视图保留 `targetKnown`/`aspect`/`cause`；目标角色只拿有原句依据、实际能感知的 `targetPerception`，不拿 `targetKnown`、关系标签、`change`/`cause` 或写手摘要。缺 `targetPerception` 时角色视图不出这条，也不提示有记录被藏。
- 甲只是猜到了，记在人物所知里，不要当成确认的关系获知。
- `no` / `unknown` 时，目标角色视图里**完全不出现**这条记录，连“有一条未获知的关系变化”和相关计数都不给；主写手视图仍可看到完整记录和扣留原因。
- 后来的获知另加一条事件，关联原来的 `relationshipId`；不改最初的态度变化，不自动生成反向关系，不回填旧接点。

## 查

`writing_relationship_query`：

- `view: "writer"`：主写手核证，带完整方向、原因、目标是否知道、原句和历史。
- `view: "character"`：必须给 `holder` 和本场 `continuationId`。
  - 自己的态度：返回 `change`/`cause`。
  - 别人对自己的态度：只在目标确实知道、`targetPerception` 有原句依据且来源可核时返回 `targetPerception`；没有 `targetKnown`、关系标签、`change`/`cause`。
  - 目标不知道/未知：记录完全不出现，不增加隐藏计数。

`continuationId` 限定本场支线和时点；后来的获知不会提前出现在旧接点。
