/**
 * C｜从个人经历依据到一条可用的本人记忆：人物本人旧经历的窄投影（并行 08，只读、纯同步）。
 *
 * 本模块只做一件事：在调用方已经给定的正式人物所知记录里，按显式 branchId + knowledgeId
 * 找到“唯一一条初始记录”，核清它确实是本人亲历、记得、且原始感知片段在同版同句里有唯一
 * 出处，然后把这一小段原样投影成一条可交给 `buildActorPacket` 的本人记忆。它不读文件、
 * 不调服务、不选下一步、不改任何旧入口或投递，也不写正式记录。
 *
 * 接受口径（均来自 C-本人旧经历.md 与共用契约.md）：
 * - 输入根为普通对象，必含 expectedVersionId/versionId、branchId、actor、knowledgeId、
 *   chapters、records。两个版本键先做编号形状检查（坏键 invalid），合法但逐字不同返回
 *   version（即使余下字段也坏）；版本门禁先于其余结构。
 * - chapters 稠密数组，至多 256 章，每章 {chapterId,revisionId,text}，chapterId 唯一、
 *   revisionId 为 sha256:<64hex>、text 可为空串；即使没有目标记录也先验章节结构。
 * - records 稠密数组，0–4096 项，每项先经 047 原 `parseKnowledgeRecord` 核基本结构；
 *   任一条（含非本人、非本支线）结构不合法都整份 invalid。随后再按未经修剪的原始编号
 *   （recordId/knowledgeId/holder、可选 branchId/previousRecordId、basis.chapterId）核
 *   形状，不允许解析器 trim 后再匹配。全体 recordId 唯一（不按支线分开）。未提供
 *   branchId 的合法旧行不作为任何支线依据。
 * - 只按显式 branchId + knowledgeId 找行：同支线同 knowledgeId 必须恰好一条初始记录。
 *   没有、多条初始、多人错挂、显式更新（哪怕最后一行记得）、带 previousRecordId 的孤立
 *   行，一律 ineligible；不挑第一、不退回上一条、不按片段或人名补齐。不同支线的同号
 *   不计入目标。选中行 holder 必须精确等于 actor。
 * - 只接受 acquisition='witnessed' 且 memory='remembers'；belief 原值保留，不改写。
 *   含任一 @cut: 话题、带任一 speechId/speechEventId/speechContinuationId、withheld 有值，
 *   或缺原始 perceivedText、有首尾空白、为空、超过 600 个 JS 单元，一律 ineligible；
 *   其中被 047 解析器直接拒绝的非字符串/纯空 perceivedText 按 invalid。
 * - 用这条正式记录的 basis 和“原始”perceivedText 作为 fragment 调 07 `auditPersonalBasis`
 *   （kind=experience，holder/memory 取自记录）。仅本人该行 located（完整引句同版唯一、
 *   片段在其内连续出现）才返回；重复、异版、无章、缺引句、片段拼接或非唯一一律
 *   ineligible。没有真凭据时不用相同文本借位，也不从 content、来源名、topics、私念或
 *   作者注释补文。
 *
 * 输出边界：
 * - 成功精确 `{ok:true,knowledge:[{text,acquisition:'witnessed',belief,memory:'remembers'}]}`，
 *   text 仅为原始本人感知片段；每次都新建普通对象与数组，不透传输入、正文、记录身份、
 *   引句、来源或任何备注。
 * - 失败只有 `{ok:false,code}`：invalid（结构/类型/重复身份/稀疏/超限）、version（两个
 *   合法版本键逐字不同）、ineligible（结构合法但本轮不能作为本人旧经历）。不回显名字、
 *   原文、私念、错误消息、路径、堆栈或异常文本；异常读取也返回固定码，不向调用方抛出。
 * - 入参可深冻结，只读一次所需自身字段，不修改输入、不缓存、不共享可变引用；根与记录上
 *   未声明字段忽略不读。本函数是内部受检输入的窄投影，不能独立充当授权入口；显式不选由
 *   调用方处理（不调用本函数），不能返回空记忆假装选择成功。
 */
import type { KnowledgeBelief } from './knowledge.js';
/** C 的失败码：结构坏 invalid、双键不同 version、结构合法但本轮不可用 ineligible。 */
export type WitnessMemoryFailureCode = 'version' | 'invalid' | 'ineligible';
/** 成功时交给 actor 的唯一一条本人旧经历；四键白名单，字段名与 ActorKnowledgeInput 对齐。 */
export interface WitnessMemoryItem {
    /** 仅为原始 perceivedText（本人实际感知的那一小段），不含整句、摘要或作者注释。 */
    readonly text: string;
    readonly acquisition: 'witnessed';
    /** 记录里的 belief 原值，不把怀疑改成相信。 */
    readonly belief: KnowledgeBelief;
    readonly memory: 'remembers';
}
/** 成功结果：有且仅有一条本人旧经历。 */
export interface WitnessMemorySuccess {
    readonly ok: true;
    readonly knowledge: readonly WitnessMemoryItem[];
}
/** 失败结果：只有 ok 与 code 两键，不带原因、路径或异常信息。 */
export interface WitnessMemoryFailure {
    readonly ok: false;
    readonly code: WitnessMemoryFailureCode;
}
export type WitnessMemoryResult = WitnessMemorySuccess | WitnessMemoryFailure;
/**
 * 从正式人物所知记录中选出一条可用的本人旧经历（只读、纯同步、不缓存、不改输入）。
 *
 * 只有显式 branchId + knowledgeId 唯一初始记录、holder 精确等于 actor、亲历且记得、
 * 原始 perceivedText 合法且经 07 核对在同版同句有唯一出处时才成功；
 * 成功结果只含 `{ok:true,knowledge:[{text,acquisition:'witnessed',belief,memory:'remembers'}]}`，
 * 失败只含 `{ok:false,code}`（invalid/version/ineligible）。不返回空记忆，不补文、不借位。
 *
 * @param input 普通对象：expectedVersionId/versionId、branchId、actor、knowledgeId、chapters、records。
 * @returns 成功为唯一一条本人感知片段；失败为固定码。
 */
export declare function selectWitnessMemory(input: unknown): WitnessMemoryResult;
