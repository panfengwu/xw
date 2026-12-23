/**
 * 全线 02｜B：一处有来路的资料，不把全史发给所有人。
 *
 * 这里只接「可选的已准备作品资料」：原文是 UTF-8 JSON 对象（形状见任务附件 编号场景.json），
 * 由 D 给定的 MaterialPort 读入；本模块不读盘、不读目录、不问用户、不写盘、不调模型。
 *
 * - 形状与预算：顶层只许 format:1、atlas{places,roads}、past{through,initial,rules,facts,notices}、
 *   cast、author{protagonist,locked,delegated,reserved}、exchange{through,place,people,reach}；
 *   任何子条目都只含原类型字段，不接受 edition、正文、选角票、模型权限、旧候选、投递记录
 *   或未确认选择（包括嵌套伪候选）。原文字节数必须 ≤1 MiB（UTF-8），超预算直接拒绝，
 *   绝不截断后再解析。所有标识/地名/键都须为无首尾空白、无控制或行分隔字符、无孤立代理项
 *   的字符串；数量与语义再经真实 evolveHistory / recallLife / nextRequests 校验。
 * - pin：inspectSource 对原始完整字符串取 port.hash(raw) 为 pin.world；作者四项按固定键序
 *   JSON.stringify({protagonist,locked,delegated,reserved}) 再取 hash 为 pin.anchors。
 *   作者三栏各自唯一、互不重叠；主角必须在 cast 中存在且身份唯一。
 * - loadScene：pin=null 是受支持的无资料状态，立即返回 {ok:true,value:null}，不调用 read。
 *   已绑定时每次都从 port 真实重读；hash(raw) 必须等于 pin.world，按同一份原文重算的
 *   作者锚点 hash 必须等于 pin.anchors，当前已核书位的 edition.world/anchors 必须与 pin
 *   完全相等。不存在、内容漂移、书位漂移、形状或规则无效一律拒绝，不自动重绑。
 *   文件里没有 edition：本次交给 composeScene 的 edition 只来自已核书位。
 * - 真实组合：调用真实 composeScene（它内部用 findRoute / evolveHistory / recallLife /
 *   nextRequests）；另按场内人顺序用真实 evolveHistory + recallLife 逐人算独立 lives。
 *   writer 只留冻结字段：主角、作者三栏与「最近至多 8 条、本地、截止前」事实，按时间正序，
 *   每条 ≤240 字符；完整本地材料超过 8 条或原文超长被截时 partial:true，不把没取到当没有。
 *   不带 id/地点/readerAt、完整历史、读者披露（SceneOutput.reader 不返回）、个人材料、提示或内部编号。
 * - carry：只读 current.carry 里有锚的上一章片段，逐条重核 holder、kind、片段及当前选定
 *   原文的 UTF-16 offset（text.slice(offset, offset+fragment.length) 必须逐字相等）。
 *   把有据片段用 Life.entries 的适当类型并入本人 lives：heard/half_heard → told，
 *   said → private，did/saw → witness；不写成 feeling/plan（不改历史动机），不写进公共事实，
 *   不冒充本场 perceived，不补全半听、不添未认来源、不把动作当结果。不在场的人不投。
 *   无来路的旧资料不猜：任何读不懂、对不上选定原文的 carry 都拒绝整份材料。
 * - verify：每个等待边界前后核活（抛错或非 true 一律当失效），实际交付前再次重读来源、
 *   比对原始字符串与 hash；任何一次失效都不交付。
 */
import type { InspectSource, LoadScene } from './continuity-contract.js';
export declare const inspectSource: InspectSource;
export declare const loadScene: (...[port, book, verify, mode]: [...Parameters<LoadScene>, ("flatten" | "separate")?]) => ReturnType<LoadScene>;
