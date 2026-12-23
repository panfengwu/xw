/**
 * A1a「普通写作试读进度」宿主接入（C）｜宿主问答与存储。
 *
 * 只依赖已锁公共契约（src/application/trial-progress-contract.ts）的类型与常量，
 * 全部能力经 createTrialProgressHost 的端口传入；不 import DSH/Zod/新包/B 源码，
 * 不读写任何宿主物理路径，不代注册工作区，不扫会话。
 *
 * 契约锁的归属（C）：宿主单句柄与串行变更——唯一打开、首建排队后再读当前、
 * 代次比较、确认清除不误删后来改选、有序关闭；dispose 后不再多问、多写、复建。
 *
 * 失败信号约定：TrialBooksTable.create/replace/remove 失败一律 reject 携带契约
 * 业务 code 的 Error（Object.assign(new Error(...), { code })）；
 * A 集成层按 code 映射固定业务文案，无 code 的异常一律按不可用收窄。
 */
import type { CreateTrialProgressHost } from '../../application/trial-progress-contract.js';
export declare const createTrialProgressHost: CreateTrialProgressHost;
