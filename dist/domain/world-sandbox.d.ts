/**
 * F1 世界沙盘：作者锚点、世界事件与感知边界。
 *
 * 纯函数层：不读文件、不调模型、不感知宿主。
 *
 * 设计边界（对应设计总纲 03/04/07）：
 * - 锚点是缰绳，不是轨道：`hard` 不可动，`direction` 只是当前方向，
 *   `authorized_blank` 由写手自行补足，`reserved` 是作者保留的决定，
 *   `secret` 是已有答案但未揭，`bendable_rule` 是会被人违反的世间规矩。
 * - 世界发生事不等于所有人获知：事件必须逐人声明感知；没有感知条目的人什么也拿不到。
 * - 假设与已发生分开：只有 `established` 的事件能进入人物投递；`hypothesis`
 *   可以同接点并存，建立其中一个不改变另一个。
 * - 程序只核对结构与作者授权标记，不判断文学取舍，也不替写手产生剧情。
 */
/** 作者锚点的类别。 */
export type WorldAnchorKind = 'hard' | 'direction' | 'authorized_blank' | 'reserved' | 'secret' | 'bendable_rule';
/** 投递渠道：看见、听清、只听半句、被告知、自己推断、没有察觉。 */
export type WorldPerceptionChannel = 'saw' | 'heard' | 'half_heard' | 'told' | 'inferred' | 'missed';
/** 事件状态：假设、已发生、已撤回。 */
export type WorldEventStatus = 'hypothesis' | 'established' | 'withdrawn';
/** 一条作者锚点。 */
export interface WorldAnchor {
    readonly id: string;
    readonly kind: WorldAnchorKind;
    /** 作者原话或作者材料的原句；不是写手概括。 */
    readonly text: string;
    /** 这句话从哪来（作者消息、作品资料路径等）；空来源的锚点不算作者锚点。 */
    readonly basis: string;
    /** `secret` 专用：作者已允许谁知道这个答案；省略表示没有对任何人物揭晓。 */
    readonly revealedTo?: readonly string[];
}
/** 事件的适用范围：地点、涉及的人、时间窗。 */
export interface WorldEventScope {
    readonly places?: readonly string[];
    readonly holders?: readonly string[];
    readonly window?: string;
}
/** 一条感知记录；`fragment` 是本人实际接触到的连续片段。 */
export interface WorldPerception {
    readonly holder: string;
    readonly channel: WorldPerceptionChannel;
    /** `missed` 传空串；其余是本人在场实际接触到的片段。 */
    readonly fragment: string;
    readonly basis?: string;
}
/** 旧任务里的显式本人发言记录；文本只含确认已经说出口的部分。 */
export interface WorldSpeech {
    readonly id: string;
    readonly speaker: string;
    readonly text: string;
}
/** 一个世界事件（可能是假设，也可能已发生）。 */
export interface WorldEvent {
    readonly id: string;
    /** 同一个接点/场次的身份；同接点的不同假设共享它，但彼此独立。 */
    readonly node: string;
    readonly title: string;
    /** 实际发生了什么（或假设会发生什么）。 */
    readonly summary: string;
    /** 调度时机：相对本场的位置。 */
    readonly timing: string;
    /** 由来：为什么在这个世界、这些人身上会发生。 */
    readonly cause: string;
    /** 影响：发生了什么后果；可以留空数组表示暂未展开。 */
    readonly effects: readonly string[];
    readonly scope: WorldEventScope;
    readonly status: WorldEventStatus;
    /** 与哪些硬约束/保留决定冲突；写手必须自己标注，程序不猜。 */
    readonly conflictsWith: readonly string[];
    /** 会解答哪些作者保留决定；没有作者授权时不许建立。 */
    readonly resolvesAnchorIds: readonly string[];
    /** 会揭开哪些秘密；投递时按 `revealedTo` 裁切。 */
    readonly revealsSecretIds: readonly string[];
    /** 作者对本次冲突/解答的授权原话；只有写手声称有授权时才填。 */
    readonly authorDecision?: string;
    readonly perceptions: readonly WorldPerception[];
    /** 旧任务显式本人发言；只交给说话者，不进入普通世界摘要或感知投递。 */
    readonly speech?: readonly WorldSpeech[];
    readonly createdAt: string;
}
/** 一份任务级世界沙盘。 */
export interface WorldSandbox {
    readonly version: 1;
    readonly anchors: readonly WorldAnchor[];
    readonly events: readonly WorldEvent[];
}
/** 校验/操作失败。 */
export interface WorldSandboxFailure {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
    readonly [key: string]: unknown;
}
/** 新增锚点的输入。 */
export interface WorldAnchorInput {
    readonly id: string;
    readonly kind: string;
    readonly text: string;
    readonly basis: string;
    readonly revealedTo?: readonly string[];
}
/** 提出事件的输入。 */
export interface WorldEventInput {
    readonly id: string;
    readonly node: string;
    readonly title: string;
    readonly summary: string;
    readonly timing: string;
    readonly cause: string;
    readonly effects?: readonly string[];
    readonly scope?: {
        readonly places?: readonly string[];
        readonly holders?: readonly string[];
        readonly window?: string;
    };
    readonly perceptions?: readonly {
        readonly holder: string;
        readonly channel: string;
        readonly fragment?: string;
        readonly basis?: string;
    }[];
    readonly conflictsWith?: readonly string[];
    readonly resolvesAnchorIds?: readonly string[];
    readonly revealsSecretIds?: readonly string[];
    readonly authorDecision?: string;
    readonly speech?: readonly {
        readonly id: string;
        readonly speaker: string;
        readonly text: string;
    }[];
}
/** 建立/撤回的结果提示。 */
export interface WorldChangeNote {
    readonly kind: 'anchor_conflict' | 'anchor_direction' | 'rule_bent' | 'secret_reveal' | 'hypothesis';
    readonly message: string;
    /** 相关锚点或事件；用于写手核对，不发给人物。 */
    readonly ids: readonly string[];
}
/** 锚点类别集合，供工具参数与校验共用。 */
export declare const WORLD_ANCHOR_KINDS: readonly WorldAnchorKind[];
/** 感知渠道集合。 */
export declare const WORLD_PERCEPTION_CHANNELS: readonly WorldPerceptionChannel[];
/**
 * 校验并规范化一份沙盘；坏文件整体拒绝，不半读。
 * @param raw 已解析的 JSON 值。
 */
export declare function parseWorldSandbox(raw: unknown): {
    readonly ok: true;
    readonly sandbox: WorldSandbox;
} | WorldSandboxFailure;
/** 空沙盘。 */
export declare function emptyWorldSandbox(): WorldSandbox;
/**
 * 新增一条作者锚点。
 * @param sandbox 当前沙盘。
 * @param input 工具传入的锚点。
 */
export declare function addWorldAnchor(sandbox: WorldSandbox, input: WorldAnchorInput): WorldSandbox | WorldSandboxFailure;
/**
 * 提出一个世界事件。只能提出假设；建立要另走 `establishWorldEvent`。
 * @param sandbox 当前沙盘。
 * @param input 写手给出的事件。
 * @param now ISO 时间（由应用层注入，保持纯函数）。
 */
export declare function proposeWorldEvent(sandbox: WorldSandbox, input: WorldEventInput, now: string): {
    readonly ok: true;
    readonly sandbox: WorldSandbox;
    readonly event: WorldEvent;
    readonly notes: readonly WorldChangeNote[];
} | WorldSandboxFailure;
/**
 * 把一个假设建立为已发生。只改这一条；同接点的其它假设保持原样。
 * @param sandbox 当前沙盘。
 * @param eventId 要建立的事件。
 */
export declare function establishWorldEvent(sandbox: WorldSandbox, eventId: string): {
    readonly ok: true;
    readonly sandbox: WorldSandbox;
    readonly event: WorldEvent;
} | WorldSandboxFailure;
/**
 * 撤回一个事件；它和它投递过的片断都不再有效。
 * @param sandbox 当前沙盘。
 * @param eventId 要撤回的事件。
 */
export declare function withdrawWorldEvent(sandbox: WorldSandbox, eventId: string): WorldSandbox | WorldSandboxFailure;
/** 一个角色实际能拿到的感知条目。 */
export interface WorldPerceived {
    readonly eventId: string;
    readonly title: string;
    readonly timing: string;
    readonly channel: WorldPerceptionChannel;
    /** 没有察觉时为空串；其余是本人实际接触到的片段。 */
    readonly fragment: string;
}
/**
 * 按人裁切已发生事件；假设、撤回、没察觉和未揭秘密都不投。
 * 不返回“藏了几条”之类的计数：隐藏条数本身也是泄漏。
 * @param sandbox 当前沙盘。
 * @param holder 人物姓名。
 */
export declare function perceptionsFor(sandbox: WorldSandbox, holder: string): readonly WorldPerceived[];
/** 面向上层/工具的公开事件视图；显式本人发言不从这里新增透传。 */
export type WorldEventView = Omit<WorldEvent, 'speech'>;
/** 去掉仅用于试读交接核对的发言记录。 */
export declare function worldEventView(event: WorldEvent): WorldEventView;
/** 沙盘状态摘要（给主写手看；不进人物上下文）。 */
export interface WorldSandboxSummary {
    readonly anchors: readonly WorldAnchor[];
    readonly hypotheses: readonly WorldEventView[];
    readonly established: readonly WorldEventView[];
    readonly withdrawn: readonly WorldEventView[];
}
/** 按状态分开列出，便于写手核对假设与已发生的边界。 */
export declare function summarizeWorldSandbox(sandbox: WorldSandbox): WorldSandboxSummary;
