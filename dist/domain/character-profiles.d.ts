/**
 * 作者维护的案头人物资料；不是人物所知记录、自动画像或正式作品状态。
 *
 * 从 0.2.11 只读原型迁入：格式、证据字段与角色边界不变，只提供解析与最小校验。
 * 本模块是纯函数层，不读文件、不写文件、不调模型。
 */
import type { StoryBasis } from './story-records.js';
/** 作者资料文件位置（工作区相对路径）；与正式索引分开。 */
export declare const CHARACTER_PROFILES_PATH = ".writing/character-profiles.json";
/** 单份人物资料的上限，防御误粘贴整本书。 */
export declare const MAX_CHARACTER_PROFILES_CHARS = 300000;
/** 一场最多取用几条旧观察；取多了就变成替人物写小传。 */
export declare const CHARACTER_PROFILE_SCENE_LIMIT = 3;
/** 一条作者观察：主题词、可选对象、观察本身与正文依据。 */
export interface CharacterProfileNote {
    readonly id: string;
    /** 显式主题词，按场匹配，不靠原句中偶然撞词。 */
    readonly topics: readonly string[];
    /** 仅适用于这个对象的观察；省略时只是该主题下的通用参考。 */
    readonly counterpart?: string;
    /** 作者概括人物在过去处境里先顾什么，不是写手指令。 */
    readonly observation: string;
    readonly basis: StoryBasis;
}
/** 一个人物的作者资料。 */
export interface CharacterProfile {
    readonly id: string;
    readonly name: string;
    readonly aliases: readonly string[];
    readonly notes: readonly CharacterProfileNote[];
}
/** 一份人物资料的完整结构。 */
export interface CharacterProfiles {
    readonly version: 1;
    readonly projectId: string;
    readonly characters: readonly CharacterProfile[];
}
/** 解析结果。 */
export type ParseCharacterProfilesResult = {
    readonly ok: true;
    readonly profiles: CharacterProfiles;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** 标签文本：非空、两端无空白、无控制字符。 */
export declare function isProfileLabel(value: unknown, max: number): value is string;
/**
 * 校验并规范化一份人物资料。
 * @param raw 已解析的 JSON 值。
 * @returns 规范化结果或第一条错误的可读原因。
 */
export declare function parseCharacterProfiles(raw: unknown): ParseCharacterProfilesResult;
/**
 * 按作者给出的姓名/别名定位人物；同一范围多名命中时交由应用层报歧义。
 * @param profiles 已校验的人物资料。
 * @param person ID、姓名或别名。
 * @returns 命中的候选。
 */
export declare function findCharacterProfiles(profiles: CharacterProfiles, person: string): readonly CharacterProfile[];
