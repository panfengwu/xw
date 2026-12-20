/**
 * 全线 04B A 线公开入口（application 层）：
 * 主控在 writing_scene_prep.conceive 里调用 `applyFull04bConception(previous, update)`，
 * 把作者/主笔给的构思更新并进会话内上一版快照；用 `full04bConceptionMissing(state)`
 * 得到“离进入本场备料还缺什么”的提醒。两者都是纯函数：不读文件、不派发演员、
 * 不落盘、不碰书位/正文，也不把构思当永久画像保存。
 *
 * update 只收这 11 个顶层键（不含 action/projectDir 等工具层字段）：
 *   intent? premise? fixed? delegated? reserved? unrevealed? tentative?
 *   direction? focus? protagonist? authorChanged?
 * 约定摘要（完整规则见 domain/full04b-a-conception.ts 头部）：
 *  - 未提供的键沿用上一版；顶层值为 undefined 视同未提供。
 *  - direction / focus / protagonist / premise 传 null 才清空；数组以整表替换，[] 清空。
 *  - direction = {text, whyNow?, uncertain?, origin?}，origin 缺省 'writer'，可为 'author'。
 *  - protagonist = {name, basis:'author'|'delegated'}|null；作者已定（basis:'author'）
 *    不可被后一次更新顶替或清空，除非 authorChanged===true 且 basis==='author'。
 *  - 同一段内容（去空白/标点归一后）不得跨 fixed/delegated/reserved/unrevealed/tentative
 *    两类出现；tentative 或 direction 的 text/whyNow/uncertain 不得包含/覆盖 reserved。
 *  - 成功时 revision 递增 1，返回纯新对象；失败只给 code 与不回显正文的中文短句。
 */

export {
  applyFull04bConception,
  full04bConceptionMissing,
  FULL04B_CONCEPTION_CLASSES,
  FULL04B_CONCEPTION_LIMITS,
  FULL04B_CONCEPTION_UPDATE_KEYS,
  full04bConceptionCompareKey,
} from '../domain/full04b-a-conception.js';

export type { Full04bConceptionClass } from '../domain/full04b-a-conception.js';
