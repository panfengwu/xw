/** 演员上一接点近况的内部保留话题；不属于普通人物知识查询语义。 */
export declare const ACTOR_CUT_TOPIC_PREFIX = "@cut:";
export declare const ACTOR_CUT_TYPES: readonly ["body", "mood", "concern"];
export type ActorCutType = (typeof ACTOR_CUT_TYPES)[number];
export declare const ACTOR_CUT_START_TOPICS: Readonly<Record<ActorCutType, string>>;
export declare const ACTOR_CUT_END_TOPICS: Readonly<Record<ActorCutType, string>>;
export declare const ACTOR_CUT_NOTE = "\u8FD9\u662F\u4F60\u5728\u4E0A\u4E00\u5904\u4EA4\u63A5\u65F6\u7684\u5904\u5883\uFF0C\u773C\u4E0B\u82E5\u6709\u53D8\u5316\u5C31\u4EE5\u773C\u4E0B\u4E3A\u51C6\uFF0C\u4E0D\u5FC5\u91CD\u63D0\u6216\u8868\u6F14\u51FA\u6765";
export interface ActorCutMarkerInfo {
    readonly reserved: readonly string[];
    readonly types: ReadonlySet<ActorCutType>;
    readonly unknown: boolean;
    readonly wellFormed: boolean;
}
/** 任一带 @cut: 前缀的话题都算内部保留标记；未知与混用由调用方拒绝。 */
export declare function hasActorCutMarker(topics: readonly string[] | undefined): boolean;
export declare function actorCutMarkerInfo(topics: readonly string[] | undefined): ActorCutMarkerInfo;
export declare function isActorCutEndMarker(topic: string): boolean;
